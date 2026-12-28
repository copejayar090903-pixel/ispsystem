import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { cache } from "@/src/lib/redis";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  readVsolOltBridgeSnapshot,
  readVsolPonTransceivers,
} from "@/src/lib/vsol-olt";
import {
  isMissingColumnError,
  isMissingTableError,
  PHASE1_MIGRATION_HINT,
  type FiberCable,
  type FiberCustomerMarker,
  type FiberFdb,
  type FiberMapPayload,
  type FiberOltDevice,
  type FiberSplitter,
  type FiberSplitterPort,
} from "@/src/lib/fiber-types";

export const runtime = "nodejs";

type Row = Record<string, any>;

/**
 * Read live PON transmit power (dBm) per PON index from the OLT.
 * Cached for 60 s so map refreshes do not wait on the OLT each time.
 * Stops waiting after 8 s and returns the cached/empty result.
 */
async function loadPonTxPower(): Promise<Record<string, number | null>> {
  const cacheKey = "fiber:pon-tx-dbm";
  const cached = await cache.get<Record<string, number | null>>(cacheKey);
  if (cached) return cached;

  const directConfigured = Boolean(
    process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY,
  );
  let bridgeConfigured = false;
  try {
    bridgeConfigured = Boolean(getVsolOltBridgeConfig());
  } catch {
    bridgeConfigured = false;
  }
  if (!bridgeConfigured && !directConfigured) return {};

  const readTx = async (): Promise<Record<string, number | null>> => {
    let pairs: Array<{ pon: string; txPowerDbm: number | null }> = [];
    // Direct SNMP is fast (one small table). The remote bridge takes longer
    // and older bridge builds do not return PON transceiver readings.
    if (directConfigured) {
      try {
        pairs = await readVsolPonTransceivers(getVsolOltConfig());
      } catch (error) {
        if (!bridgeConfigured) throw error;
      }
    }
    if (pairs.length === 0 && bridgeConfigured) {
      const snapshot = await readVsolOltBridgeSnapshot();
      pairs = snapshot.ponTransceivers ?? [];
    }
    const out: Record<string, number | null> = {};
    for (const item of pairs) {
      out[String(item.pon)] = typeof item.txPowerDbm === "number" ? item.txPowerDbm : null;
    }
    return out;
  };

  try {
    const result = await Promise.race([
      readTx(),
      new Promise<Record<string, number | null>>((resolve) =>
        setTimeout(() => resolve({}), 8000),
      ),
    ]);
    const ttl = Object.keys(result).length > 0 ? 60 : 30;
    await cache.set(cacheKey, result, ttl);
    return result;
  } catch (error) {
    console.warn(
      "[GET /api/fiber/map] PON TX power read failed:",
      error instanceof Error ? error.message : String(error),
    );
    await cache.set(cacheKey, {}, 30);
    return {};
  }
}

/**
 * The VSOL OLT is configured through environment variables, not the device
 * table. Register it once as a network_devices row so it shows on the Fiber
 * Map and can be pinned to a location.
 */
async function ensureConfiguredOltDevice(supabase: ReturnType<typeof createSupabaseServerClient>) {
  const host = process.env.VSOL_OLT_HOST?.trim();
  if (!host) return;
  try {
    const { data: existing, error: findErr } = await supabase
      .from("network_devices")
      .select("id")
      .eq("device_type", "olt")
      .eq("management_ip", host)
      .limit(1);
    if (findErr || (existing && existing.length > 0)) return;
    const { error: insertErr } = await supabase.from("network_devices").insert({
      device_name: process.env.VSOL_OLT_NAME?.trim() || `VSOL OLT ${host}`,
      device_type: "olt",
      management_ip: host,
      connection_status: "unknown",
      vendor: "VSOL",
      metadata: {},
    });
    if (insertErr) {
      console.warn("[GET /api/fiber/map] could not register configured OLT:", insertErr.message);
    }
  } catch (error) {
    console.warn(
      "[GET /api/fiber/map] OLT registration failed:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function safeSelect(
  promise: PromiseLike<{ data: Row[] | null; error: any }>,
): Promise<{ rows: Row[]; missingTable: boolean; missingColumn: boolean; error: string | null }> {
  try {
    const { data, error } = await promise;
    if (error) {
      if (isMissingTableError(error)) {
        return { rows: [], missingTable: true, missingColumn: false, error: error.message };
      }
      if (isMissingColumnError(error)) {
        return { rows: [], missingTable: false, missingColumn: true, error: error.message };
      }
      return { rows: [], missingTable: false, missingColumn: false, error: error.message ?? String(error) };
    }
    return { rows: data ?? [], missingTable: false, missingColumn: false, error: null };
  } catch (err) {
    return {
      rows: [],
      missingTable: false,
      missingColumn: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const supabase = createSupabaseServerClient();

    await ensureConfiguredOltDevice(supabase);

    const [
      ponTxPower,
      devicesRes,
      onusRes,
      ponPortsRes,
      odfsRes,
      polesRes,
      fdbsRes,
      splittersRes,
      splitterPortsRes,
      cablesRes,
      coresRes,
      splicesRes,
      outagesRes,
      maintenanceRes,
      customersExtRes,
    ] = await Promise.all([
      loadPonTxPower(),
      safeSelect(supabase.from("network_devices").select("*").eq("device_type", "olt")),
      safeSelect(supabase.from("olt_onus").select("id, serial_number, pon_index, onu_index, rx_power, tx_power, status, gpon_state")),
      safeSelect(supabase.from("pon_ports").select("*").order("pon_index", { ascending: true })),
      safeSelect(supabase.from("fiber_odfs").select("*").order("code", { ascending: true })),
      safeSelect(supabase.from("fiber_poles").select("*").order("code", { ascending: true })),
      safeSelect(supabase.from("fiber_fdbs").select("*").order("code", { ascending: true })),
      safeSelect(supabase.from("fiber_splitters").select("*").order("code", { ascending: true })),
      safeSelect(supabase.from("fiber_splitter_ports").select("*").order("port_number", { ascending: true })),
      safeSelect(supabase.from("fiber_cables").select("*").order("code", { ascending: true })),
      safeSelect(supabase.from("fiber_cores").select("cable_id, status")),
      safeSelect(supabase.from("fiber_splices").select("*").order("spliced_at", { ascending: false })),
      safeSelect(supabase.from("network_outages").select("*").order("started_at", { ascending: false })),
      safeSelect(supabase.from("maintenance_records").select("*").order("scheduled_start", { ascending: false })),
      safeSelect(
        supabase
          .from("customers")
          .select("id, account_number, full_name, pppoe_username, status, address, contact_number, olt_pon, olt_onu_id, olt_onu_serial, latitude, longitude, splitter_port_id, deleted_at, plans(plan_name)")
          .order("full_name", { ascending: true }),
      ),
    ]);

    // pon_ports starts empty on a new install. Seed one row per PON that the
    // OLT reports live, so each FDB can be linked to its PON port.
    let ponRows = ponPortsRes.rows;
    const oltDeviceId = devicesRes.rows[0]?.id as string | undefined;
    const livePonIndexes = Object.keys(ponTxPower).filter((key) => /^\d+$/.test(key));
    if (
      oltDeviceId &&
      livePonIndexes.length > 0 &&
      !ponPortsRes.missingTable &&
      !ponPortsRes.missingColumn
    ) {
      const have = new Set(ponRows.map((p) => String(p.pon_index)));
      const missing = livePonIndexes.filter((index) => !have.has(index));
      if (missing.length > 0) {
        const { error: ponSeedErr } = await supabase.from("pon_ports").upsert(
          missing.map((index) => ({
            olt_device_id: oltDeviceId,
            port_name: `PON ${index}`,
            pon_index: index,
            admin_status: "unknown",
            oper_status: "unknown",
          })),
          { onConflict: "olt_device_id,pon_index", ignoreDuplicates: true },
        );
        if (ponSeedErr) {
          console.warn("[GET /api/fiber/map] could not seed PON ports:", ponSeedErr.message);
        } else {
          const fresh = await safeSelect(
            supabase.from("pon_ports").select("*").order("pon_index", { ascending: true }),
          );
          ponRows = fresh.rows;
        }
      }
    }

    // Fallback query for customers if Phase 1 columns aren't migrated yet
    let customerRows = customersExtRes.rows;
    let onuRows = onusRes.rows;
    if (customersExtRes.missingColumn) {
      const legacy = await safeSelect(
        supabase
          .from("customers")
          .select("id, account_number, full_name, pppoe_username, status, address, contact_number, olt_pon, olt_onu_id, olt_onu_serial, plans(plan_name)")
          .order("full_name", { ascending: true }),
      );
      customerRows = legacy.rows;
    }
    if (onusRes.missingColumn) {
      const legacyOnus = await safeSelect(
        supabase.from("olt_onus").select("id, serial_number, pon_index, onu_index, rx_power, tx_power, status"),
      );
      onuRows = legacyOnus.rows;
    }

    const migrationRequired =
      fdbsRes.missingTable ||
      cablesRes.missingTable ||
      polesRes.missingTable ||
      customersExtRes.missingColumn
        ? PHASE1_MIGRATION_HINT
        : null;

    // Index ONUs by serial & pon:onu_index for fast lookup
    const onuById = new Map<string, Row>();
    const onuBySerial = new Map<string, Row>();
    const onuByPonIndex = new Map<string, Row>();
    for (const onu of onuRows) {
      onuById.set(onu.id, onu);
      if (onu.serial_number) {
        onuBySerial.set(String(onu.serial_number).trim().toUpperCase(), onu);
      }
      if (onu.pon_index && onu.onu_index) {
        onuByPonIndex.set(`${onu.pon_index}:${onu.onu_index}`, onu);
      }
    }

    // Resolve the physical connection point (FDB / splitter / port) for each customer
    const portById = new Map<string, Row>();
    const portByCustomer = new Map<string, Row>();
    for (const p of splitterPortsRes.rows) {
      portById.set(p.id, p);
      if (p.customer_id) portByCustomer.set(p.customer_id, p);
    }
    const splitterById = new Map<string, Row>();
    for (const s of splittersRes.rows) splitterById.set(s.id, s);
    const fdbById = new Map<string, Row>();
    for (const f of fdbsRes.rows) fdbById.set(f.id, f);

    const connectionForCustomer = (customerId: string, splitterPortId: string | null) => {
      const port = (splitterPortId ? portById.get(splitterPortId) : null) ?? portByCustomer.get(customerId) ?? null;
      if (!port) return null;
      const splitter = splitterById.get(port.splitter_id);
      const fdb = splitter ? fdbById.get(splitter.fdb_id) : null;
      if (!splitter) return null;
      return {
        port,
        splitter,
        fdb: fdb ?? null,
      };
    };

    // Build customer markers (exclude deleted)
    const activeCustomerRows = customerRows.filter(
      (c) => c.status !== "deleted" && !c.deleted_at,
    );
    const customerById = new Map<string, FiberCustomerMarker>();
    const allCustomers: FiberCustomerMarker[] = activeCustomerRows.map((c) => {
      const serialKey = c.olt_onu_serial ? String(c.olt_onu_serial).trim().toUpperCase() : null;
      const ponKey = c.olt_pon && c.olt_onu_id ? `${c.olt_pon}:${c.olt_onu_id}` : null;
      const onu = (serialKey && onuBySerial.get(serialKey)) || (ponKey && onuByPonIndex.get(ponKey)) || null;
      const connection = connectionForCustomer(c.id, c.splitter_port_id ?? null);
      const marker: FiberCustomerMarker = {
        id: c.id,
        account_number: c.account_number ?? "",
        full_name: c.full_name ?? "",
        pppoe_username: c.pppoe_username ?? "",
        status: c.status ?? "active",
        address: c.address ?? null,
        contact_number: c.contact_number ?? null,
        plan_name: c.plans?.plan_name ?? null,
        latitude: typeof c.latitude === "number" ? c.latitude : null,
        longitude: typeof c.longitude === "number" ? c.longitude : null,
        olt_pon: c.olt_pon ?? null,
        olt_onu_id: c.olt_onu_id ?? null,
        olt_onu_serial: c.olt_onu_serial ?? null,
        splitter_port_id: connection?.port.id ?? c.splitter_port_id ?? null,
        onu_id: onu?.id ?? null,
        rx_power: typeof onu?.rx_power === "number" ? onu.rx_power : null,
        tx_power: typeof onu?.tx_power === "number" ? onu.tx_power : null,
        gpon_state: onu?.gpon_state ?? onu?.status ?? null,
        connection_fdb_id: connection?.fdb?.id ?? null,
        connection_fdb_code: connection?.fdb?.code ?? null,
        connection_fdb_name: connection?.fdb?.name ?? null,
        connection_splitter_code: connection?.splitter?.code ?? null,
        connection_splitter_port: connection?.port?.port_number ?? null,
        connection_splitter_ratio: connection?.splitter?.split_ratio ?? null,
      };
      customerById.set(marker.id, marker);
      return marker;
    });

    const placedCustomers = allCustomers.filter((c) => c.latitude !== null && c.longitude !== null);
    const unplacedCustomers = allCustomers.filter((c) => c.latitude === null || c.longitude === null);

    // Cascade links: child splitter fed from a parent splitter port.
    const splitterCodeById = new Map<string, string>();
    for (const s of splittersRes.rows) splitterCodeById.set(s.id, String(s.code ?? ""));
    const childCodeByPort = new Map<string, string>();
    for (const s of splittersRes.rows) {
      const meta = (s.metadata ?? {}) as { parent_splitter_id?: unknown; parent_port_number?: unknown };
      if (meta.parent_splitter_id && meta.parent_port_number !== undefined && meta.parent_port_number !== null) {
        childCodeByPort.set(`${String(meta.parent_splitter_id)}:${String(meta.parent_port_number)}`, String(s.code ?? ""));
      }
    }

    // Index splitter ports by splitter_id
    const portsBySplitter = new Map<string, FiberSplitterPort[]>();
    for (const p of splitterPortsRes.rows) {
      const cust = p.customer_id ? customerById.get(p.customer_id) : null;
      const onu = p.onu_id ? onuById.get(p.onu_id) : null;
      const entry: FiberSplitterPort = {
        id: p.id,
        splitter_id: p.splitter_id,
        port_number: p.port_number,
        status: p.status,
        customer_id: p.customer_id ?? null,
        onu_id: p.onu_id ?? null,
        notes: p.notes ?? null,
        customer_name: cust?.full_name ?? null,
        pppoe_username: cust?.pppoe_username ?? null,
        customer_status: cust?.status ?? null,
        onu_serial: onu?.serial_number ?? cust?.olt_onu_serial ?? null,
        rx_power: typeof onu?.rx_power === "number" ? onu.rx_power : cust?.rx_power ?? null,
        tx_power: typeof onu?.tx_power === "number" ? onu.tx_power : cust?.tx_power ?? null,
        feeds_splitter_code: childCodeByPort.get(`${p.splitter_id}:${p.port_number}`) ?? null,
      };
      const list = portsBySplitter.get(p.splitter_id) ?? [];
      list.push(entry);
      portsBySplitter.set(p.splitter_id, list);
    }

    // Index splitters by fdb_id
    const splittersByFdb = new Map<string, FiberSplitter[]>();
    let totalSplitterPorts = 0;
    let usedSplitterPorts = 0;
    for (const s of splittersRes.rows) {
      const ports = portsBySplitter.get(s.id) ?? [];
      const used = ports.filter((p) => p.status === "occupied" || p.status === "reserved").length;
      const total = ports.length || Number(s.output_count ?? 0);
      totalSplitterPorts += total;
      usedSplitterPorts += used;
      const splitterMeta = (s.metadata ?? {}) as {
        technology?: string | null;
        ratio?: string | null;
        parent_splitter_id?: string | null;
        parent_port_number?: number | null;
      };
      const parentSplitterId = splitterMeta.parent_splitter_id ?? null;
      const entry: FiberSplitter = {
        id: s.id,
        code: s.code,
        name: s.name ?? null,
        fdb_id: s.fdb_id,
        split_ratio: s.split_ratio ?? "1:8",
        input_count: Number(s.input_count ?? 1),
        output_count: Number(s.output_count ?? 8),
        status: s.status ?? "active",
        notes: s.notes ?? null,
        technology: splitterMeta.technology ?? null,
        ratio: splitterMeta.ratio ?? null,
        parent_splitter_id: parentSplitterId,
        parent_splitter_code: parentSplitterId ? splitterCodeById.get(parentSplitterId) ?? null : null,
        parent_port_number:
          splitterMeta.parent_port_number !== undefined && splitterMeta.parent_port_number !== null
            ? Number(splitterMeta.parent_port_number)
            : null,
        ports,
        used_ports: used,
        available_ports: Math.max(0, total - used - ports.filter((p) => p.status === "damaged").length),
      };
      const list = splittersByFdb.get(s.fdb_id) ?? [];
      list.push(entry);
      splittersByFdb.set(s.fdb_id, list);
    }

    const fdbs: FiberFdb[] = fdbsRes.rows.map((f) => {
      const splitters = splittersByFdb.get(f.id) ?? [];
      const used = splitters.reduce((sum, s) => sum + s.used_ports, 0);
      const total = splitters.reduce((sum, s) => sum + (s.ports.length || s.output_count), 0);
      return {
        id: f.id,
        code: f.code,
        name: f.name,
        odf_id: f.odf_id ?? null,
        pon_port_id: f.pon_port_id ?? null,
        pole_id: f.pole_id ?? null,
        status: f.status ?? "active",
        capacity: f.capacity ?? null,
        latitude: f.latitude,
        longitude: f.longitude,
        address: f.address ?? null,
        notes: f.notes ?? null,
        splitters,
        used_ports: used,
        total_ports: total,
      };
    });

    // Core utilization per cable
    const coreSummaryByCable = new Map<
      string,
      { available: number; occupied: number; reserved: number; damaged: number }
    >();
    for (const core of coresRes.rows) {
      const s = coreSummaryByCable.get(core.cable_id) ?? {
        available: 0,
        occupied: 0,
        reserved: 0,
        damaged: 0,
      };
      if (core.status in s) {
        s[core.status as keyof typeof s] += 1;
      }
      coreSummaryByCable.set(core.cable_id, s);
    }

    const cables: FiberCable[] = cablesRes.rows.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      cable_type: c.cable_type,
      installation_type: c.installation_type,
      core_count: Number(c.core_count ?? 0),
      length_meters: typeof c.length_meters === "number" ? c.length_meters : null,
      status: c.status,
      from_node_type: c.from_node_type ?? null,
      from_node_id: c.from_node_id ?? null,
      to_node_type: c.to_node_type ?? null,
      to_node_id: c.to_node_id ?? null,
      geometry_geojson: c.geometry_geojson ?? null,
      notes: c.notes ?? null,
      core_summary: coreSummaryByCable.get(c.id) ?? {
        available: Number(c.core_count ?? 0),
        occupied: 0,
        reserved: 0,
        damaged: 0,
      },
    }));

    const olts: FiberOltDevice[] = devicesRes.rows.map((d) => ({
      id: d.id,
      device_name: d.device_name,
      device_type: d.device_type,
      management_ip: d.management_ip ?? null,
      connection_status: d.connection_status ?? null,
      last_seen: d.last_seen ?? null,
      vendor: d.vendor ?? null,
      model: d.model ?? null,
      latitude: typeof d.metadata?.latitude === "number" ? d.metadata.latitude : null,
      longitude: typeof d.metadata?.longitude === "number" ? d.metadata.longitude : null,
    }));

    const payload: FiberMapPayload = {
      capturedAt: new Date().toISOString(),
      migrationRequired,
      olts,
      ponPorts: ponRows.map((p) => ({
        ...p,
        tx_power_dbm: ponTxPower[String(p.pon_index)] ?? null,
      })) as FiberMapPayload["ponPorts"],
      odfs: odfsRes.rows as FiberMapPayload["odfs"],
      poles: polesRes.rows as FiberMapPayload["poles"],
      fdbs,
      cables,
      splices: splicesRes.rows as FiberMapPayload["splices"],
      outages: outagesRes.rows as FiberMapPayload["outages"],
      maintenance: maintenanceRes.rows as FiberMapPayload["maintenance"],
      customers: placedCustomers,
      unplacedCustomers,
      onus: onuRows.map((o) => ({
        id: o.id,
        serial_number: o.serial_number ?? null,
        pon_index: o.pon_index ?? null,
        onu_index: o.onu_index ?? null,
        rx_power: typeof o.rx_power === "number" ? o.rx_power : null,
        tx_power: typeof o.tx_power === "number" ? o.tx_power : null,
        status: o.status ?? null,
      })),
      summary: {
        olts: olts.length,
        odfs: odfsRes.rows.length,
        poles: polesRes.rows.length,
        fdbs: fdbs.length,
        splitters: splittersRes.rows.length,
        usedSplitterPorts,
        totalSplitterPorts,
        cables: cables.length,
        totalCableMeters: Math.round(
          cables.reduce((sum, c) => sum + (c.length_meters ?? 0), 0),
        ),
        placedCustomers: placedCustomers.length,
        unplacedCustomers: unplacedCustomers.length,
        openOutages: outagesRes.rows.filter((o) => o.status !== "resolved").length,
        activeMaintenance: maintenanceRes.rows.filter(
          (m) => m.status === "scheduled" || m.status === "in_progress",
        ).length,
      },
    };

    return NextResponse.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load fiber map data.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
