import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { isMissingTableError, PHASE1_MIGRATION_HINT } from "@/src/lib/fiber-types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const supabase = createSupabaseServerClient();

    const [
      devicesRes,
      ponPortsRes,
      odfsRes,
      fdbsRes,
      splittersRes,
      portsRes,
      onusRes,
      customersRes,
    ] = await Promise.all([
      supabase.from("network_devices").select("id, device_name, device_type, connection_status, management_ip"),
      supabase.from("pon_ports").select("id, olt_device_id, port_name, pon_index, oper_status, registered_onus, online_onus"),
      supabase.from("fiber_odfs").select("id, code, name, olt_device_id, status"),
      supabase.from("fiber_fdbs").select("id, code, name, odf_id, pon_port_id, status"),
      supabase.from("fiber_splitters").select("id, code, name, fdb_id, split_ratio, output_count, status"),
      supabase.from("fiber_splitter_ports").select("id, splitter_id, port_number, status, customer_id, onu_id"),
      supabase.from("olt_onus").select("id, serial_number, pon_index, onu_index, rx_power, status"),
      supabase.from("customers").select("id, full_name, pppoe_username, status, olt_pon, olt_onu_id, olt_onu_serial"),
    ]);

    if (
      isMissingTableError(ponPortsRes.error) ||
      isMissingTableError(fdbsRes.error) ||
      isMissingTableError(splittersRes.error)
    ) {
      return NextResponse.json(
        {
          migrationRequired: PHASE1_MIGRATION_HINT,
          routers: (devicesRes.data ?? []).filter((d) => d.device_type === "mikrotik"),
          olts: (devicesRes.data ?? []).filter((d) => d.device_type === "olt"),
          ponPorts: [],
          odfs: [],
          fdbs: [],
          splitters: [],
          ports: [],
          onus: onusRes.data ?? [],
          customers: customersRes.data ?? [],
        },
        { status: 200 },
      );
    }

    const devices = devicesRes.data ?? [];
    return NextResponse.json({
      migrationRequired: null,
      routers: devices.filter((d) => d.device_type === "mikrotik"),
      olts: devices.filter((d) => d.device_type === "olt"),
      ponPorts: ponPortsRes.data ?? [],
      odfs: odfsRes.data ?? [],
      fdbs: fdbsRes.data ?? [],
      splitters: splittersRes.data ?? [],
      ports: portsRes.data ?? [],
      onus: onusRes.data ?? [],
      customers: customersRes.data ?? [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load FTTH topology." },
      { status: 500 },
    );
  }
}
