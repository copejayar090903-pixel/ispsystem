import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { getActivePPPoESessions } from "@/src/lib/mikrotik";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  getVsolMacAddressesForOnu,
  getPppoeMacForCustomer,
  matchCustomersByPppoeMac,
  matchOnuForCustomer,
  normalizeMacAddress,
  parseVsolOltSnapshot,
  readVsolOltBridgeSnapshot,
  readVsolOltSnapshot,
  type VsolOltSnapshot,
} from "@/src/lib/vsol-olt";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const viaBridge = Boolean(getVsolOltBridgeConfig());
    const snapshot = viaBridge
      ? await readVsolOltBridgeSnapshot()
      : await readVsolOltSnapshot(getVsolOltConfig());
    return await createReadingsResponse(snapshot, viaBridge ? "bridge" : "snmp");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read VSOL OLT.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The OLT snapshot request must contain valid JSON." }, { status: 400 });
  }

  let snapshot: VsolOltSnapshot;
  try {
    snapshot = parseVsolOltSnapshot(body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid OLT snapshot.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    return await createReadingsResponse(snapshot, "local");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read VSOL OLT.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function createReadingsResponse(
  snapshot: VsolOltSnapshot,
  source: "local" | "bridge" | "snmp",
) {
  const onus = snapshot.onus;
  const macLocations = new Map(snapshot.macLocations);
  const supabase = createSupabaseServerClient();
  const { data: customers, error } = await supabase
    .from("customers")
    .select("id, account_number, full_name, pppoe_username, olt_pon, olt_onu_id, olt_onu_serial")
    .neq("status", "deleted")
    .order("full_name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load customer ONU mappings: ${error.message}`);
  }

  const sessionsResult = await Promise.allSettled([getActivePPPoESessions()]);
  const macMatchingErrors = snapshot.macLocationsError
    ? [`Failed to read the VSOL learned-MAC table: ${snapshot.macLocationsError}`]
    : [];
  const sessions =
    sessionsResult[0].status === "fulfilled" ? sessionsResult[0].value : [];

  if (sessionsResult[0].status === "rejected") {
    macMatchingErrors.push(
      `Failed to read MikroTik PPPoE sessions: ${errorMessage(sessionsResult[0].reason)}`,
    );
  }

  const unmappedCustomers = (customers ?? []).filter(
    (customer) =>
      !customer.olt_pon &&
      !customer.olt_onu_id &&
      !customer.olt_onu_serial,
  );
  const macMatches = matchCustomersByPppoeMac(
    unmappedCustomers,
    sessions,
    onus,
    macLocations,
  );
  const macMatchingMessage = macMatchingErrors.length
    ? macMatchingErrors.join(" ")
    : macLocations.size === 0
      ? "The VSOL MAC table returned no learned MAC locations. Check that the OLT firmware supports the configured table OID."
      : sessions.length === 0
        ? "No active MikroTik PPPoE sessions are available to compare."
        : macMatches.size === 0
          ? `No unique MAC matches found across ${sessions.length} active sessions and ${macLocations.size} learned MAC locations.`
          : `Found ${macMatches.size} unique PPPoE MAC match${macMatches.size === 1 ? "" : "es"}.`;

  const readings = (customers ?? []).map((customer) => {
    const hasManualMapping = Boolean(
      customer.olt_onu_serial ||
      (customer.olt_pon && customer.olt_onu_id),
    );
    const customerMacAddress = getPppoeMacForCustomer(
      customer.pppoe_username,
      sessions,
    );
    const macMatch = macMatches.get(customer.id) ?? null;
    const macMatchedOnu = macMatch?.onu ?? null;
    const onu = hasManualMapping
      ? matchOnuForCustomer(customer, onus)
      : macMatchedOnu;
    const hasMapping = hasManualMapping || Boolean(macMatchedOnu);
    const learnedMacAddresses = getVsolMacAddressesForOnu(onu, macLocations);
    if (hasManualMapping && customerMacAddress) {
      const normalizedLearnedMacs = learnedMacAddresses
        .map((mac) => normalizeMacAddress(mac))
        .filter((mac): mac is string => mac !== null);
      if (!normalizedLearnedMacs.includes(customerMacAddress)) {
        learnedMacAddresses.unshift(customerMacAddress);
      }
    }
    const macAddresses =
      macMatch && !hasManualMapping
        ? [
            macMatch.macAddress,
            ...learnedMacAddresses.filter((mac) => mac !== macMatch.macAddress),
          ]
        : learnedMacAddresses;
    const customerMacInVsolTable =
      customerMacAddress !== null && macLocations.has(customerMacAddress);
    const macMatchMessage =
      hasManualMapping || macMatch
        ? null
        : !customerMacAddress
          ? "No active PPPoE MAC found for this customer."
          : !customerMacInVsolTable
            ? "Customer MAC is not present in the VSOL learned-MAC table."
            : macLocations.get(customerMacAddress)?.length !== 1
              ? "Customer MAC has multiple VSOL ONU locations."
              : "MAC location found, but no matching ONU optical reading was returned.";

    return {
      customerId: customer.id,
      accountNumber: customer.account_number,
      fullName: customer.full_name,
      pppoeUsername: customer.pppoe_username,
      customerMacAddress,
      pon: onu?.pon ?? customer.olt_pon,
      onuId: onu?.onuId ?? customer.olt_onu_id,
      serial: onu?.serial ?? customer.olt_onu_serial,
      mappingMethod: macMatchedOnu ? "pppoe_mac" : hasManualMapping ? "manual" : null,
      macAddresses,
      macMatchMessage,
      rxPowerDbm: onu?.rxPowerDbm ?? null,
      txPowerDbm: onu?.txPowerDbm ?? null,
      readingStatus: !hasMapping
        ? "mapping_required"
        : !onu
          ? "onu_not_found"
          : onu.rxPowerDbm === null || onu.txPowerDbm === null
            ? "partial"
            : "available",
    };
  });

  return NextResponse.json({
    olt: { online: true, source },
    readAt: snapshot.capturedAt,
    totalCustomers: readings.length,
    mappedCustomers: readings.filter((row) => row.readingStatus !== "mapping_required").length,
    onuOptions: onus
      .filter((onu) => onu.serial)
      .map(({ index, serial, pon, onuId }) => ({
        index,
        serial,
        pon,
        onuId,
      })),
    macMatching: {
      activePppoeSessions: sessions.length,
      learnedMacLocations: macLocations.size,
      matchedCustomers: macMatches.size,
      message: macMatchingMessage,
      error: macMatchingErrors.length ? macMatchingErrors.join(" ") : null,
    },
    readings,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
