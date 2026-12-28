import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { writeLog } from "@/src/lib/activity-log";
import {
  computeGeoJsonLengthMeters,
  isMissingTableError,
  PHASE1_MIGRATION_HINT,
  type GeoJsonLineString,
} from "@/src/lib/fiber-types";

export const runtime = "nodejs";

const lineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z
    .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
    .min(2),
});

const createCableSchema = z.object({
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  cable_type: z.enum(["feeder", "distribution", "drop", "backbone"]).default("distribution"),
  installation_type: z.enum(["aerial", "underground", "duct", "indoor"]).default("aerial"),
  core_count: z.number().int().positive().max(288).default(12),
  length_meters: z.number().positive().optional().nullable(),
  status: z.enum(["active", "planned", "maintenance", "damaged", "retired"]).default("active"),
  from_node_type: z.string().max(40).optional().nullable(),
  from_node_id: z.string().uuid().optional().nullable(),
  to_node_type: z.string().max(40).optional().nullable(),
  to_node_id: z.string().uuid().optional().nullable(),
  geometry_geojson: lineStringSchema.nullable().optional(),
  notes: z.string().max(1000).optional().nullable(),
});

const updateCableSchema = createCableSchema.partial().extend({
  id: z.string().uuid(),
});

const STANDARD_CORE_COLORS = [
  "Blue",
  "Orange",
  "Green",
  "Brown",
  "Slate",
  "White",
  "Red",
  "Black",
  "Yellow",
  "Violet",
  "Rose",
  "Aqua",
];

function handleDbError(error: any) {
  if (isMissingTableError(error)) {
    return NextResponse.json(
      {
        error: `Database migration required. Run ${PHASE1_MIGRATION_HINT}.`,
        migrationRequired: PHASE1_MIGRATION_HINT,
      },
      { status: 503 },
    );
  }
  return NextResponse.json({ error: error?.message ?? "Database error." }, { status: 500 });
}

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const supabase = createSupabaseServerClient();
    const { data, error } = await supabase
      .from("fiber_cables")
      .select("*, fiber_cores(*)")
      .order("code", { ascending: true });

    if (error) return handleDbError(error);
    return NextResponse.json({ routes: data ?? [] });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load fiber routes." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const parsed = createCableSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const computedLen = computeGeoJsonLengthMeters(
      (parsed.data.geometry_geojson as GeoJsonLineString | null) ?? null,
    );

    const supabase = createSupabaseServerClient();
    const { data: cable, error } = await supabase
      .from("fiber_cables")
      .insert({
        ...parsed.data,
        length_meters: parsed.data.length_meters ?? computedLen,
      })
      .select()
      .single();

    if (error) return handleDbError(error);

    // Seed fiber_cores rows matching core_count using TIA-598 color codes
    const cores = Array.from({ length: parsed.data.core_count }, (_, i) => ({
      cable_id: cable.id,
      core_number: i + 1,
      tube_color: STANDARD_CORE_COLORS[Math.floor(i / 12) % STANDARD_CORE_COLORS.length],
      core_color: STANDARD_CORE_COLORS[i % STANDARD_CORE_COLORS.length],
      status: "available",
    }));
    const { error: coreErr } = await supabase.from("fiber_cores").insert(cores);
    if (coreErr) {
      console.warn("[POST /api/fiber/routes] failed to seed cores:", coreErr.message);
    }

    await writeLog({
      event_type: "system",
      description: `Fiber route created: ${cable.code} (${cable.name}, ${cable.core_count} cores).`,
      metadata: { module: "fiber_gis", cable_id: cable.id },
    });

    return NextResponse.json({ route: cable }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create fiber route." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const parsed = updateCableSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { id, ...updates } = parsed.data;
    const computedLen =
      updates.geometry_geojson !== undefined
        ? computeGeoJsonLengthMeters((updates.geometry_geojson as GeoJsonLineString | null) ?? null)
        : undefined;

    const supabase = createSupabaseServerClient();
    const { data, error } = await supabase
      .from("fiber_cables")
      .update({
        ...updates,
        ...(computedLen !== undefined && updates.length_meters === undefined
          ? { length_meters: computedLen }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single();

    if (error) return handleDbError(error);

    await writeLog({
      event_type: "system",
      description: `Fiber route updated: ${data.code}.`,
      metadata: { module: "fiber_gis", cable_id: id },
    });

    return NextResponse.json({ route: data });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update fiber route." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Query param 'id' is required." }, { status: 400 });
    }

    const supabase = createSupabaseServerClient();
    const { error } = await supabase.from("fiber_cables").delete().eq("id", id);
    if (error) return handleDbError(error);

    await writeLog({
      event_type: "system",
      description: `Fiber route deleted (${id}).`,
      metadata: { module: "fiber_gis", cable_id: id },
    });

    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to delete fiber route." },
      { status: 500 },
    );
  }
}
