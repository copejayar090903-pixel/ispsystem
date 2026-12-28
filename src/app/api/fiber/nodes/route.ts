import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { writeLog } from "@/src/lib/activity-log";
import {
  isMissingColumnError,
  isMissingTableError,
  PHASE1_MIGRATION_HINT,
} from "@/src/lib/fiber-types";
import {
  ensureStraightCable,
  findNearestOlt,
  getLocatedFdb,
  listLocatedOlts,
} from "@/src/lib/fiber-auto-link";

type SupabaseServer = ReturnType<typeof createSupabaseServerClient>;

/**
 * After a customer is linked to a splitter port and has map coordinates,
 * make sure a drop line exists from their FDB box to their location.
 */
async function ensureCustomerDrop(
  supabase: SupabaseServer,
  customerId: string,
  customerName: string,
  lat: number,
  lng: number,
) {
  try {
    const { data: ports } = await supabase
      .from("fiber_splitter_ports")
      .select("id, splitter_id")
      .eq("customer_id", customerId)
      .limit(1);
    const port = ports?.[0];
    if (!port) return null;
    const { data: splitter } = await supabase
      .from("fiber_splitters")
      .select("fdb_id")
      .eq("id", port.splitter_id)
      .maybeSingle();
    if (!splitter?.fdb_id) return null;
    const { data: fdb } = await supabase
      .from("fiber_fdbs")
      .select("id, code, latitude, longitude")
      .eq("id", splitter.fdb_id)
      .maybeSingle();
    if (!fdb || typeof fdb.latitude !== "number" || typeof fdb.longitude !== "number") {
      return null;
    }
    return await ensureStraightCable(supabase, {
      fromType: "fdb",
      fromId: fdb.id,
      fromLat: fdb.latitude,
      fromLng: fdb.longitude,
      toType: "customer",
      toId: customerId,
      toLat: lat,
      toLng: lng,
      cableType: "drop",
      coreCount: 1,
      name: `${fdb.code} → ${customerName}`,
    });
  } catch (error) {
    console.warn(
      "[fiber nodes] drop line auto-link failed:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * If a splitter is fed from this splitter port, return the child splitter.
 * The cascade link is stored in the child splitter's metadata.
 */
async function findChildSplitterFeedingPort(
  supabase: SupabaseServer,
  splitterId: string,
  portNumber: number,
): Promise<{ id: string; code: string } | null> {
  const { data, error } = await supabase
    .from("fiber_splitters")
    .select("id, code")
    .eq("metadata->>parent_splitter_id", splitterId)
    .eq("metadata->>parent_port_number", String(portNumber))
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return { id: data[0].id, code: data[0].code };
}

export const runtime = "nodejs";

const latSchema = z.number().min(-90).max(90);
const lngSchema = z.number().min(-180).max(180);

const nodeKindSchema = z.enum([
  "pole",
  "odf",
  "fdb",
  "splitter",
  "splitter_port",
  "outage",
  "maintenance",
  "customer_location",
  "olt_location",
]);

const createSchemas = {
  pole: z.object({
    code: z.string().min(1).max(64),
    label: z.string().max(120).optional().nullable(),
    pole_type: z.string().max(40).default("distribution"),
    status: z.string().max(40).default("active"),
    latitude: latSchema,
    longitude: lngSchema,
    address: z.string().max(255).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }),
  odf: z.object({
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    olt_device_id: z.string().uuid().optional().nullable(),
    total_ports: z.number().int().positive().max(1024).optional().nullable(),
    used_ports: z.number().int().min(0).max(1024).default(0),
    status: z.string().max(40).default("active"),
    latitude: latSchema.optional().nullable(),
    longitude: lngSchema.optional().nullable(),
    address: z.string().max(255).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }),
  fdb: z.object({
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    odf_id: z.string().uuid().optional().nullable(),
    pon_port_id: z.string().uuid().optional().nullable(),
    pole_id: z.string().uuid().optional().nullable(),
    status: z.string().max(40).default("active"),
    capacity: z.number().int().positive().max(512).optional().nullable(),
    latitude: latSchema,
    longitude: lngSchema,
    address: z.string().max(255).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }),
  splitter: z.object({
    code: z.string().min(1).max(64),
    name: z.string().max(120).optional().nullable(),
    fdb_id: z.string().uuid(),
    split_ratio: z.string().min(3).max(16).default("1:2"),
    technology: z.enum(["FBT", "PLC"]).optional().nullable(),
    ratio: z.string().max(24).optional().nullable(),
    // Optional cascade: feed this splitter from an output port of another splitter.
    parent_splitter_id: z.string().uuid().optional().nullable(),
    parent_port_number: z.number().int().positive().max(128).optional().nullable(),
    input_count: z.number().int().positive().max(16).default(1),
    output_count: z.number().int().positive().max(128).default(2),
    status: z.string().max(40).default("active"),
    notes: z.string().max(1000).optional().nullable(),
  }).refine(
    (v) => (!v.parent_splitter_id && !v.parent_port_number) || (Boolean(v.parent_splitter_id) && Boolean(v.parent_port_number)),
    { message: "Choose both a parent splitter and one of its ports." },
  ),
  outage: z.object({
    title: z.string().min(2).max(160),
    description: z.string().max(1000).optional().nullable(),
    severity: z.enum(["critical", "high", "medium", "low", "info"]).default("high"),
    status: z.enum(["open", "investigating", "mitigated", "resolved"]).default("open"),
    affected_entity_type: z.string().max(40).optional().nullable(),
    affected_entity_id: z.string().uuid().optional().nullable(),
    latitude: latSchema.optional().nullable(),
    longitude: lngSchema.optional().nullable(),
    affected_customer_count: z.number().int().min(0).default(0),
  }),
  maintenance: z.object({
    title: z.string().min(2).max(160),
    description: z.string().max(1000).optional().nullable(),
    entity_type: z.string().max(40).optional().nullable(),
    entity_id: z.string().uuid().optional().nullable(),
    status: z.enum(["scheduled", "in_progress", "completed", "cancelled"]).default("scheduled"),
    scheduled_start: z.string().optional().nullable(),
    scheduled_end: z.string().optional().nullable(),
    performed_by: z.string().max(120).optional().nullable(),
    latitude: latSchema.optional().nullable(),
    longitude: lngSchema.optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  }),
};

const tableByKind: Record<string, string> = {
  pole: "fiber_poles",
  odf: "fiber_odfs",
  fdb: "fiber_fdbs",
  splitter: "fiber_splitters",
  splitter_port: "fiber_splitter_ports",
  outage: "network_outages",
  maintenance: "maintenance_records",
};

function handleDbError(error: any) {
  if (isMissingTableError(error) || isMissingColumnError(error)) {
    return NextResponse.json(
      {
        error: `Database migration required. Run ${PHASE1_MIGRATION_HINT}.`,
        migrationRequired: PHASE1_MIGRATION_HINT,
      },
      { status: 503 },
    );
  }
  return NextResponse.json({ error: error?.message ?? "Database operation failed." }, { status: 500 });
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const kindParsed = nodeKindSchema.safeParse(body?.kind);
    if (!kindParsed.success) {
      return NextResponse.json({ error: "Invalid node kind." }, { status: 400 });
    }
    const kind = kindParsed.data;
    const supabase = createSupabaseServerClient();

    if (kind === "customer_location" || kind === "olt_location" || kind === "splitter_port") {
      return NextResponse.json(
        { error: `Use PATCH for kind '${kind}'.` },
        { status: 400 },
      );
    }

    const schema = createSchemas[kind];
    const parsed = schema.safeParse(body?.data);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const table = tableByKind[kind];
    let insertPayload: Record<string, unknown> = parsed.data as Record<string, unknown>;
    let parentPortRow: { id: string; customer_id: string | null } | null = null;
    let parentFdbId: string | null = null;
    if (kind === "splitter") {
      const {
        technology,
        ratio,
        parent_splitter_id,
        parent_port_number,
        ...rest
      } = insertPayload as {
        technology?: string | null;
        ratio?: string | null;
        parent_splitter_id?: string | null;
        parent_port_number?: number | null;
        [key: string]: unknown;
      };
      if (parent_splitter_id && parent_port_number) {
        const { data: parentSplitter, error: parentErr } = await supabase
          .from("fiber_splitters")
          .select("id, code, fdb_id")
          .eq("id", parent_splitter_id)
          .maybeSingle();
        if (parentErr) return handleDbError(parentErr);
        if (!parentSplitter) {
          return NextResponse.json({ error: "Parent splitter was not found." }, { status: 400 });
        }
        const { data: parentPort, error: parentPortErr } = await supabase
          .from("fiber_splitter_ports")
          .select("id, customer_id, status")
          .eq("splitter_id", parent_splitter_id)
          .eq("port_number", parent_port_number)
          .maybeSingle();
        if (parentPortErr) return handleDbError(parentPortErr);
        if (!parentPort) {
          return NextResponse.json(
            { error: `Parent splitter has no port ${parent_port_number}.` },
            { status: 400 },
          );
        }
        if (parentPort.customer_id) {
          return NextResponse.json(
            { error: "The selected parent port already feeds a customer." },
            { status: 400 },
          );
        }
        parentPortRow = { id: parentPort.id, customer_id: parentPort.customer_id ?? null };
        parentFdbId = parentSplitter.fdb_id ?? null;
      }
      insertPayload = {
        ...rest,
        metadata: {
          ...(technology ? { technology } : {}),
          ...(ratio ? { ratio } : {}),
          ...(parent_splitter_id ? { parent_splitter_id } : {}),
          ...(parent_splitter_id && parent_port_number ? { parent_port_number } : {}),
        },
      };
    }
    const { data, error } = await supabase
      .from(table)
      .insert(insertPayload)
      .select()
      .single();

    if (error) return handleDbError(error);

    // Auto-create splitter ports 1..output_count when creating a splitter
    if (kind === "splitter" && data?.id) {
      const splitterData = parsed.data as z.infer<typeof createSchemas.splitter>;
      const outputCount = Number(splitterData.output_count);
      const ports = Array.from({ length: outputCount }, (_, idx) => ({
        splitter_id: data.id,
        port_number: idx + 1,
        status: "available",
      }));
      const { error: portsError } = await supabase.from("fiber_splitter_ports").insert(ports);
      if (portsError) {
        console.warn("[POST /api/fiber/nodes] splitter ports auto-seed warning:", portsError.message);
      }
      // Mark the parent splitter port as used by this child splitter.
      if (parentPortRow) {
        const { error: parentLinkErr } = await supabase
          .from("fiber_splitter_ports")
          .update({
            status: "occupied",
            notes: `Feeds ${splitterData.code}`,
            updated_at: new Date().toISOString(),
          })
          .eq("id", parentPortRow.id);
        if (parentLinkErr) {
          console.warn("[POST /api/fiber/nodes] parent port link warning:", parentLinkErr.message);
        }
      }
    }

    await writeLog({
      event_type: "system",
      description: `Fiber GIS ${kind} created: ${(parsed.data as { code?: string; title?: string }).code ?? (parsed.data as { title?: string }).title ?? data.id}.`,
      metadata: { module: "fiber_gis", kind, id: data.id },
    });

    // Adding a located box (FDB / ODF) draws a straight line from the nearest
    // located OLT automatically, so the map shows the OLT-to-box line.
    let autoLinked = false;
    const created = parsed.data as {
      latitude?: number | null;
      longitude?: number | null;
      code?: string;
      fdb_id?: string;
    };
    // A cassette fed from a splitter in another FDB gets a 1-core line between the two boxes.
    if (kind === "splitter" && parentFdbId && created.fdb_id && parentFdbId !== created.fdb_id) {
      const [parentBox, childBox] = await Promise.all([
        getLocatedFdb(supabase, parentFdbId),
        getLocatedFdb(supabase, created.fdb_id),
      ]);
      if (parentBox && childBox) {
        const cable = await ensureStraightCable(supabase, {
          fromType: "fdb",
          fromId: parentBox.id,
          fromLat: parentBox.lat,
          fromLng: parentBox.lng,
          toType: "fdb",
          toId: childBox.id,
          toLat: childBox.lat,
          toLng: childBox.lng,
          cableType: "distribution",
          coreCount: 1,
          name: `${parentBox.code} → ${childBox.code}`,
        });
        autoLinked = Boolean(cable);
      }
    }
    if (
      kind !== "splitter" &&
      (kind === "fdb" || kind === "odf") &&
      typeof created.latitude === "number" &&
      typeof created.longitude === "number"
    ) {
      const olts = await listLocatedOlts(supabase);
      const nearest = findNearestOlt(olts, created.latitude, created.longitude);
      if (nearest) {
        const cable = await ensureStraightCable(supabase, {
          fromType: "olt",
          fromId: nearest.id,
          fromLat: nearest.lat,
          fromLng: nearest.lng,
          toType: kind,
          toId: data.id,
          toLat: created.latitude,
          toLng: created.longitude,
          cableType: kind === "odf" ? "feeder" : "distribution",
          name: `${nearest.device_name} → ${created.code ?? kind.toUpperCase()}`,
        });
        autoLinked = Boolean(cable);
      }
    }

    return NextResponse.json({ node: data, autoLinked }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create fiber node." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const kindParsed = nodeKindSchema.safeParse(body?.kind);
    const id = typeof body?.id === "string" ? body.id : null;
    if (!kindParsed.success || !id) {
      return NextResponse.json({ error: "Valid 'kind' and 'id' are required." }, { status: 400 });
    }
    const kind = kindParsed.data;
    const data = body?.data && typeof body.data === "object" ? body.data : {};
    const supabase = createSupabaseServerClient();

    if (kind === "customer_location") {
      const parsed = z
        .object({
          latitude: latSchema.nullable().optional(),
          longitude: lngSchema.nullable().optional(),
          splitter_port_id: z.string().uuid().nullable().optional(),
          onu_id: z.string().uuid().nullable().optional(),
        })
        .safeParse(data);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid customer coordinates." }, { status: 400 });
      }
      const now = new Date().toISOString();

      // Connect / disconnect the customer to an FDB splitter port (LCP).
      if (parsed.data.splitter_port_id !== undefined) {
        const nextPortId = parsed.data.splitter_port_id;
        const { data: currentPorts } = await supabase
          .from("fiber_splitter_ports")
          .select("id, status")
          .eq("customer_id", id);
        for (const oldPort of currentPorts ?? []) {
          if (oldPort.id === nextPortId) continue;
          await supabase
            .from("fiber_splitter_ports")
            .update({
              customer_id: null,
              onu_id: null,
              status: oldPort.status === "damaged" ? "damaged" : "available",
              updated_at: now,
            })
            .eq("id", oldPort.id);
        }
        if (nextPortId) {
          const { data: port, error: portErr } = await supabase
            .from("fiber_splitter_ports")
            .select("id, splitter_id, port_number")
            .eq("id", nextPortId)
            .maybeSingle();
          if (portErr) return handleDbError(portErr);
          if (!port) {
            return NextResponse.json({ error: "Selected splitter port was not found." }, { status: 404 });
          }
          if (port.splitter_id && port.port_number) {
            const feeder = await findChildSplitterFeedingPort(supabase, port.splitter_id, port.port_number);
            if (feeder) {
              return NextResponse.json(
                { error: `This port feeds splitter ${feeder.code}. Choose a free port.` },
                { status: 400 },
              );
            }
          }
          // Release the port from any other customer first.
          await supabase
            .from("customers")
            .update({ splitter_port_id: null, updated_at: now })
            .eq("splitter_port_id", nextPortId)
            .neq("id", id);
          const { error: occErr } = await supabase
            .from("fiber_splitter_ports")
            .update({ customer_id: id, status: "occupied", updated_at: now })
            .eq("id", nextPortId);
          if (occErr) return handleDbError(occErr);
        }
      }

      const customerUpdate: Record<string, unknown> = { updated_at: now };
      if (parsed.data.latitude !== undefined) customerUpdate.latitude = parsed.data.latitude;
      if (parsed.data.longitude !== undefined) customerUpdate.longitude = parsed.data.longitude;
      if (parsed.data.splitter_port_id !== undefined) {
        customerUpdate.splitter_port_id = parsed.data.splitter_port_id;
      }
      const { data: updated, error } = await supabase
        .from("customers")
        .update(customerUpdate)
        .eq("id", id)
        .select("id, full_name, latitude, longitude, splitter_port_id")
        .single();
      if (error) return handleDbError(error);

      let autoLinked = false;
      if (
        typeof updated.latitude === "number" &&
        typeof updated.longitude === "number"
      ) {
        const drop = await ensureCustomerDrop(
          supabase,
          updated.id,
          updated.full_name ?? "Customer",
          updated.latitude,
          updated.longitude,
        );
        autoLinked = Boolean(drop);
      }

      await writeLog({
        event_type: "customer_updated",
        customer_name: updated.full_name ?? null,
        description: `Updated Fiber Map location for ${updated.full_name}.`,
        metadata: { module: "fiber_gis", customer_id: id, ...parsed.data },
      });
      return NextResponse.json({ node: updated, autoLinked });
    }

    if (kind === "olt_location") {
      const parsed = z
        .object({
          latitude: latSchema.nullable(),
          longitude: lngSchema.nullable(),
        })
        .safeParse(data);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid OLT coordinates." }, { status: 400 });
      }
      const { data: existing, error: fetchErr } = await supabase
        .from("network_devices")
        .select("metadata, device_name")
        .eq("id", id)
        .single();
      if (fetchErr) return handleDbError(fetchErr);
      const nextMeta = {
        ...(existing?.metadata ?? {}),
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
      };
      const { data: updated, error } = await supabase
        .from("network_devices")
        .update({ metadata: nextMeta, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select()
        .single();
      if (error) return handleDbError(error);

      // Pinning an OLT draws straight feeder/distribution lines from the OLT
      // to every located FDB / ODF box that has no line from this OLT yet.
      let linkedCount = 0;
      if (
        typeof parsed.data.latitude === "number" &&
        typeof parsed.data.longitude === "number"
      ) {
        const oltLat = parsed.data.latitude;
        const oltLng = parsed.data.longitude;
        const [fdbsRes, odfsRes] = await Promise.all([
          supabase.from("fiber_fdbs").select("id, code, latitude, longitude"),
          supabase.from("fiber_odfs").select("id, code, latitude, longitude"),
        ]);
        const boxes: Array<{
          kind: "fdb" | "odf";
          id: string;
          code: string;
          latitude: number | null;
          longitude: number | null;
        }> = [
          ...((fdbsRes.data ?? []) as Array<{ id: string; code: string; latitude: number | null; longitude: number | null }>).map((r) => ({ ...r, kind: "fdb" as const })),
          ...((odfsRes.data ?? []) as Array<{ id: string; code: string; latitude: number | null; longitude: number | null }>).map((r) => ({ ...r, kind: "odf" as const })),
        ];
        for (const box of boxes) {
          if (typeof box.latitude !== "number" || typeof box.longitude !== "number") continue;
          const cable = await ensureStraightCable(supabase, {
            fromType: "olt",
            fromId: id,
            fromLat: oltLat,
            fromLng: oltLng,
            toType: box.kind,
            toId: box.id,
            toLat: box.latitude,
            toLng: box.longitude,
            cableType: box.kind === "odf" ? "feeder" : "distribution",
            name: `${updated.device_name ?? existing?.device_name ?? "OLT"} → ${box.code}`,
          });
          if (cable) linkedCount += 1;
        }
      }

      await writeLog({
        event_type: "system",
        description: `Fiber GIS OLT location updated (${updated.device_name ?? id}).`,
        metadata: { module: "fiber_gis", kind, id, ...parsed.data },
      });
      return NextResponse.json({ node: updated, autoLinkedCount: linkedCount });
    }

    if (kind === "splitter_port") {
      const parsed = z
        .object({
          status: z.enum(["available", "occupied", "reserved", "damaged"]).optional(),
          customer_id: z.string().uuid().nullable().optional(),
          onu_id: z.string().uuid().nullable().optional(),
          notes: z.string().max(500).nullable().optional(),
        })
        .safeParse(data);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid splitter port payload." }, { status: 400 });
      }
      const now = new Date().toISOString();
      if (parsed.data.customer_id) {
        const { data: targetPort } = await supabase
          .from("fiber_splitter_ports")
          .select("splitter_id, port_number")
          .eq("id", id)
          .maybeSingle();
        if (targetPort?.splitter_id && targetPort.port_number) {
          const feeder = await findChildSplitterFeedingPort(
            supabase,
            targetPort.splitter_id,
            targetPort.port_number,
          );
          if (feeder) {
            return NextResponse.json(
              { error: `This port feeds splitter ${feeder.code}. Choose a free port.` },
              { status: 400 },
            );
          }
        }
      }
      const updateObj: Record<string, unknown> = {
        ...parsed.data,
        updated_at: now,
      };
      // Do not let the port status fight an explicit status update.
      if ("customer_id" in parsed.data && !parsed.data.status) {
        updateObj.status = parsed.data.customer_id ? "occupied" : "available";
      }
      const { data: updated, error } = await supabase
        .from("fiber_splitter_ports")
        .update(updateObj)
        .eq("id", id)
        .select()
        .single();
      if (error) return handleDbError(error);

      // Keep customers.splitter_port_id in sync when customer_id is changed
      let autoLinked = false;
      if ("customer_id" in parsed.data) {
        const nextCustomerId = parsed.data.customer_id ?? null;
        if (nextCustomerId) {
          // A customer can only sit on one cassette port: release their other ports.
          const { data: otherPorts } = await supabase
            .from("fiber_splitter_ports")
            .select("id, status")
            .eq("customer_id", nextCustomerId)
            .neq("id", id);
          for (const other of otherPorts ?? []) {
            await supabase
              .from("fiber_splitter_ports")
              .update({
                customer_id: null,
                onu_id: null,
                status: other.status === "damaged" ? "damaged" : "available",
                updated_at: now,
              })
              .eq("id", other.id);
          }
          await supabase
            .from("customers")
            .update({ splitter_port_id: null, updated_at: now })
            .eq("splitter_port_id", id)
            .neq("id", nextCustomerId);
          const { data: customer } = await supabase
            .from("customers")
            .update({ splitter_port_id: id, updated_at: now })
            .eq("id", nextCustomerId)
            .select("id, full_name, latitude, longitude")
            .maybeSingle();
          if (
            customer &&
            typeof customer.latitude === "number" &&
            typeof customer.longitude === "number"
          ) {
            const drop = await ensureCustomerDrop(
              supabase,
              customer.id,
              customer.full_name ?? "Customer",
              customer.latitude,
              customer.longitude,
            );
            autoLinked = Boolean(drop);
          }
        } else {
          await supabase
            .from("customers")
            .update({ splitter_port_id: null, updated_at: now })
            .eq("splitter_port_id", id);
        }
      }

      await writeLog({
        event_type: "system",
        description: `Updated splitter port ${updated.port_number} status to ${updated.status}.`,
        metadata: { module: "fiber_gis", splitter_port_id: id, ...parsed.data },
      });
      return NextResponse.json({ node: updated, autoLinked });
    }

    const table = tableByKind[kind];
    const allowedUpdate = { ...data, updated_at: new Date().toISOString() };
    delete allowedUpdate.id;
    delete allowedUpdate.created_at;

    const { data: updated, error } = await supabase
      .from(table)
      .update(allowedUpdate)
      .eq("id", id)
      .select()
      .single();

    if (error) return handleDbError(error);

    await writeLog({
      event_type: "system",
      description: `Fiber GIS ${kind} updated (${id}).`,
      metadata: { module: "fiber_gis", kind, id },
    });

    return NextResponse.json({ node: updated });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update fiber node." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const kindParsed = nodeKindSchema.safeParse(searchParams.get("kind"));
    const id = searchParams.get("id");
    if (!kindParsed.success || !id) {
      return NextResponse.json({ error: "Query params 'kind' and 'id' are required." }, { status: 400 });
    }
    const kind = kindParsed.data;
    const table = tableByKind[kind];
    if (!table || kind === "splitter_port") {
      return NextResponse.json({ error: `Deleting kind '${kind}' is not supported.` }, { status: 400 });
    }

    const supabase = createSupabaseServerClient();
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) return handleDbError(error);

    await writeLog({
      event_type: "system",
      description: `Fiber GIS ${kind} deleted (${id}).`,
      metadata: { module: "fiber_gis", kind, id },
    });

    return NextResponse.json({ deleted: true, kind, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to delete fiber node." },
      { status: 500 },
    );
  }
}
