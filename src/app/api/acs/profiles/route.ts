import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import { writeLog } from "@/src/lib/activity-log";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { dbErrorResponse, listVendorProfiles, migrationRequiredFor } from "@/src/lib/acs-service";

export const runtime = "nodejs";

const dataModelSchema = z.enum(["TR-098", "TR-181", "hybrid"]);

const mappingSchema = z.object({
  logical_key: z.string().trim().min(1).max(64),
  parameter_path: z.string().trim().min(1).max(255),
  value_type: z.string().trim().min(1).max(32).default("string"),
  writable: z.boolean().default(false),
  description: z.string().max(500).optional().nullable(),
});

const profileFields = {
  vendor: z.string().trim().min(1).max(64),
  model_pattern: z.string().trim().min(1).max(120).default("*"),
  data_model: dataModelSchema,
  supports_wifi: z.boolean().default(true),
  supports_reboot: z.boolean().default(true),
  supports_diagnostics: z.boolean().default(true),
  supports_firmware_upgrade: z.boolean().default(false),
  notes: z.string().max(1000).optional().nullable(),
  mappings: z.array(mappingSchema).max(100).optional(),
};

const createProfileSchema = z.object(profileFields);
const updateProfileSchema = z
  .object({
    id: z.string().uuid(),
    vendor: profileFields.vendor.optional(),
    model_pattern: profileFields.model_pattern.optional(),
    data_model: dataModelSchema.optional(),
    supports_wifi: z.boolean().optional(),
    supports_reboot: z.boolean().optional(),
    supports_diagnostics: z.boolean().optional(),
    supports_firmware_upgrade: z.boolean().optional(),
    notes: z.string().max(1000).optional().nullable(),
    mappings: z.array(mappingSchema).max(100).optional(),
  });

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505");
}

async function loadProfileWithMappings(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  id: string,
) {
  const profileRes = await supabase.from("acs_vendor_profiles").select("*").eq("id", id).maybeSingle();
  if (profileRes.error) throw profileRes.error;
  const mappingsRes = await supabase
    .from("acs_parameter_mappings")
    .select("*")
    .eq("profile_id", id)
    .order("logical_key", { ascending: true });
  if (mappingsRes.error && !migrationRequiredFor(mappingsRes.error)) throw mappingsRes.error;
  return { ...profileRes.data, mappings: mappingsRes.data ?? [] };
}

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const supabase = createSupabaseServerClient();
    const { profiles, migrationRequired } = await listVendorProfiles(supabase);
    return NextResponse.json({ profiles, migrationRequired });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = createProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const { mappings, ...profileData } = parsed.data;
    const supabase = createSupabaseServerClient();

    const insertRes = await supabase
      .from("acs_vendor_profiles")
      .insert({ ...profileData, updated_at: new Date().toISOString() })
      .select("*")
      .single();
    if (insertRes.error) {
      if (isUniqueViolation(insertRes.error)) {
        return NextResponse.json(
          { error: "A vendor profile with the same vendor, model pattern, and data model already exists." },
          { status: 409 },
        );
      }
      throw insertRes.error;
    }

    if (mappings && mappings.length > 0) {
      const mappingRows = mappings.map((mapping) => ({ ...mapping, profile_id: insertRes.data.id }));
      const mappingRes = await supabase.from("acs_parameter_mappings").insert(mappingRows);
      if (mappingRes.error) {
        // Clean up the profile so a failed mapping insert does not leave a partial profile.
        await supabase.from("acs_vendor_profiles").delete().eq("id", insertRes.data.id);
        throw mappingRes.error;
      }
    }

    await writeLog({
      event_type: "system",
      description: `ACS vendor profile created: ${profileData.vendor} ${profileData.model_pattern} (${profileData.data_model}).`,
      metadata: { module: "acs", profile_id: insertRes.data.id },
    });

    const profile = await loadProfileWithMappings(supabase, insertRes.data.id);
    return NextResponse.json({ profile }, { status: 201 });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function PATCH(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const { id, mappings, ...profileData } = parsed.data;
    const supabase = createSupabaseServerClient();

    const existingRes = await supabase.from("acs_vendor_profiles").select("id").eq("id", id).maybeSingle();
    if (existingRes.error) throw existingRes.error;
    if (!existingRes.data) {
      return NextResponse.json({ error: "Vendor profile not found." }, { status: 404 });
    }

    const { error: updateError } = await supabase
      .from("acs_vendor_profiles")
      .update({ ...profileData, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (updateError) {
      if (isUniqueViolation(updateError)) {
        return NextResponse.json(
          { error: "A vendor profile with the same vendor, model pattern, and data model already exists." },
          { status: 409 },
        );
      }
      throw updateError;
    }

    if (mappings !== undefined) {
      const deleteRes = await supabase.from("acs_parameter_mappings").delete().eq("profile_id", id);
      if (deleteRes.error) throw deleteRes.error;
      if (mappings.length > 0) {
        const mappingRows = mappings.map((mapping) => ({ ...mapping, profile_id: id }));
        const insertRes = await supabase.from("acs_parameter_mappings").insert(mappingRows);
        if (insertRes.error) throw insertRes.error;
      }
    }

    await writeLog({
      event_type: "system",
      description: `ACS vendor profile updated (${id}).`,
      metadata: { module: "acs", profile_id: id },
    });

    const profile = await loadProfileWithMappings(supabase, id);
    return NextResponse.json({ profile });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function DELETE(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const parsed = z.string().uuid().safeParse(searchParams.get("id"));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Query param 'id' must be a valid profile UUID." },
        { status: 400 },
      );
    }
    const id = parsed.data;
    const supabase = createSupabaseServerClient();

    const existingRes = await supabase.from("acs_vendor_profiles").select("id, vendor, model_pattern, data_model").eq("id", id).maybeSingle();
    if (existingRes.error) throw existingRes.error;
    if (!existingRes.data) {
      return NextResponse.json({ error: "Vendor profile not found." }, { status: 404 });
    }

    const deleteRes = await supabase.from("acs_vendor_profiles").delete().eq("id", id);
    if (deleteRes.error) throw deleteRes.error;

    await writeLog({
      event_type: "system",
      description: `ACS vendor profile deleted: ${existingRes.data.vendor} ${existingRes.data.model_pattern} (${existingRes.data.data_model}).`,
      metadata: { module: "acs", profile_id: id },
    });

    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
