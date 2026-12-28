import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { writeLog } from "@/src/lib/activity-log";
import { isMissingTableError, PHASE1_MIGRATION_HINT } from "@/src/lib/fiber-types";

export const runtime = "nodejs";

const updateCoreSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["available", "occupied", "reserved", "damaged"]).optional(),
  notes: z.string().max(500).nullable().optional(),
  assigned_to_type: z.string().max(40).nullable().optional(),
  assigned_to_id: z.string().uuid().nullable().optional(),
});

const createSpliceSchema = z.object({
  code: z.string().max(64).optional().nullable(),
  pole_id: z.string().uuid().optional().nullable(),
  fdb_id: z.string().uuid().optional().nullable(),
  source_core_id: z.string().uuid(),
  target_core_id: z.string().uuid(),
  loss_db: z.number().min(0).max(20).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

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
    const { searchParams } = new URL(request.url);
    const cableId = searchParams.get("cableId");
    const supabase = createSupabaseServerClient();

    let coresQuery = supabase
      .from("fiber_cores")
      .select("*")
      .order("core_number", { ascending: true });
    if (cableId) coresQuery = coresQuery.eq("cable_id", cableId);

    const [coresRes, splicesRes] = await Promise.all([
      coresQuery,
      supabase.from("fiber_splices").select("*").order("spliced_at", { ascending: false }),
    ]);

    if (coresRes.error) return handleDbError(coresRes.error);
    if (splicesRes.error) return handleDbError(splicesRes.error);

    return NextResponse.json({
      cores: coresRes.data ?? [],
      splices: splicesRes.data ?? [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load cores and splices." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const parsed = updateCoreSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid core update payload." }, { status: 400 });
    }
    const { id, ...updates } = parsed.data;
    const supabase = createSupabaseServerClient();
    const { data, error } = await supabase
      .from("fiber_cores")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single();
    if (error) return handleDbError(error);
    return NextResponse.json({ core: data });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update fiber core." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const parsed = createSpliceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid splice payload." }, { status: 400 });
    }
    if (parsed.data.source_core_id === parsed.data.target_core_id) {
      return NextResponse.json(
        { error: "Source and target fiber cores must be different." },
        { status: 400 },
      );
    }

    const supabase = createSupabaseServerClient();
    const { data, error } = await supabase
      .from("fiber_splices")
      .insert(parsed.data)
      .select()
      .single();
    if (error) return handleDbError(error);

    await writeLog({
      event_type: "system",
      description: `Fiber splice created (${data.id}).`,
      metadata: { module: "fiber_gis", splice_id: data.id },
    });

    return NextResponse.json({ splice: data }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create splice." },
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
    const { error } = await supabase.from("fiber_splices").delete().eq("id", id);
    if (error) return handleDbError(error);
    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to delete splice." },
      { status: 500 },
    );
  }
}
