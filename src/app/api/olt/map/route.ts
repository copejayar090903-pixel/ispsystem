import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { getActivePPPoESessions } from "@/src/lib/mikrotik";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  matchCustomersByPppoeMac,
  readVsolLanMacLocations,
  readVsolOltBridgeSnapshot,
  readVsolOnus,
} from "@/src/lib/vsol-olt";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const supabase = createSupabaseServerClient();
    const { data: customers, error } = await supabase
      .from("customers")
      .select("id, pppoe_username, olt_pon, olt_onu_id, olt_onu_serial")
      .neq("status", "deleted");

    if (error) {
      throw new Error(`Failed to load customer ONU mappings: ${error.message}`);
    }

    const activeCustomers = (customers ?? []).filter(
      (customer) =>
        !customer.olt_pon?.trim() &&
        !customer.olt_onu_id?.trim() &&
        !customer.olt_onu_serial?.trim(),
    );
    let onus;
    let macLocations;
    if (getVsolOltBridgeConfig()) {
      const snapshot = await readVsolOltBridgeSnapshot();
      if (snapshot.macLocationsError) {
        throw new Error(
          `Failed to read the VSOL learned-MAC table: ${snapshot.macLocationsError}`,
        );
      }
      onus = snapshot.onus;
      macLocations = new Map(snapshot.macLocations);
    } else {
      const config = getVsolOltConfig();
      onus = await readVsolOnus(config);
      macLocations = await readVsolLanMacLocations(config);
    }
    const sessions = await getActivePPPoESessions();
    const matches = matchCustomersByPppoeMac(
      activeCustomers,
      sessions,
      onus,
      macLocations,
    );

    let mappedCount = 0;
    let conflictCount = 0;

    for (const [customerId, match] of matches) {
      const { onu } = match;
      const { data, error: updateError } = await supabase
        .from("customers")
        .update({
          olt_pon: onu.pon,
          olt_onu_id: onu.onuId,
          olt_onu_serial: onu.serial,
        })
        .eq("id", customerId)
        .is("olt_pon", null)
        .is("olt_onu_id", null)
        .is("olt_onu_serial", null)
        .select("id")
        .maybeSingle();

      if (updateError) {
        throw new Error(`Failed to save an ONU MAC match: ${updateError.message}`);
      }
      if (data) mappedCount += 1;
      else conflictCount += 1;
    }

    return NextResponse.json({
      mappedCount,
      eligibleCustomers: activeCustomers.length,
      activePppoeSessions: sessions.length,
      learnedMacLocations: macLocations.size,
      conflictCount,
      message:
        macLocations.size === 0
          ? "The OLT returned no learned LAN MAC locations. Confirm this firmware supports the configured MAC-table OID."
          : mappedCount === 0
            ? "No unique PPPoE caller-ID matches were found. Only unique matches are mapped."
            : `Mapped ${mappedCount} customer${mappedCount === 1 ? "" : "s"} by PPPoE MAC.`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to map customers by MAC.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
