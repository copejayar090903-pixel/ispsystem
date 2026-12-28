import { createSupabaseServerClient } from "./supabase";
import { getActivePPPoESessions } from "./mikrotik";
import {
  getPppoeMacForCustomer,
  getVsolMacAddressesForOnu,
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  matchCustomersByPppoeMac,
  normalizeMacAddress,
  normalizeSerial,
  readVsolOltBridgeSnapshot,
  readVsolOltSnapshot,
  readVsolOnus,
  readVsolPonTransceivers,
  type VsolOltSnapshot,
} from "./vsol-olt";

type Row = Record<string, any>;

const LOW_SIGNAL_DBM = -27;
const LOS_SIGNAL_DBM = -35;

export type OnuSignal = "ok" | "low" | "los" | "unknown";
export type OnuDeviceStatus = "online" | "offline" | "los";

export type OnuOverview = {
  capturedAt: string;
  olt: {
    status: "online" | "offline" | "not_configured";
    name: string;
    ip: string | null;
    source: "bridge" | "snmp" | null;
    lastSync: string | null;
    ponPorts: number;
    registeredOnus: number;
    onlineOnus: number;
    error: string | null;
  };
  counts: {
    total: number;
    online: number;
    offline: number;
    los: number;
    lowSignal: number;
    onlinePct: number | null;
  };
  ponPorts: Array<{
    pon: string;
    total: number;
    online: number;
    offline: number;
    los: number;
    avgRxDbm: number | null;
    status: "online" | "warning" | "offline";
  }>;
  onus: Array<{
    index: string;
    serial: string | null;
    pon: string | null;
    onuId: string | null;
    rxPowerDbm: number | null;
    txPowerDbm: number | null;
    status: OnuDeviceStatus;
    signal: OnuSignal;
    customerId: string | null;
    customerName: string | null;
    accountNumber: string | null;
    planName: string | null;
    macAddresses: string[];
    vlan: string | null;
    mappingMethod: "manual" | "pppoe_mac" | null;
    napFdb: string | null;
    napDetail: string | null;
    distanceM: number | null;
  }>;
  events: Array<{
    id: string;
    type: "los" | "offline" | "low_signal" | "olt_offline";
    label: string;
    target: string;
    timestamp: string;
  }>;
  macMatching: {
    activePppoeSessions: number;
    learnedMacLocations: number;
    matchedCustomers: number;
    message: string;
  };
  ponTransceivers: Array<{
    pon: string;
    temperatureC: number | null;
    voltageV: number | null;
    biasMa: number | null;
    txPowerDbm: number | null;
  }>;
  ponTransceiversError: string | null;
};

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, digits = 2) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

async function runQuery(
  promise: PromiseLike<{ data: Row[] | null; error: any }>,
  label: string,
) {
  try {
    const { data, error } = await promise;
    if (error) {
      console.warn(`[ONU Overview] ${label} query failed:`, error.message ?? error);
      return { rows: [] as Row[], error };
    }
    return { rows: data ?? [], error: null };
  } catch (error) {
    console.warn(`[ONU Overview] ${label} query threw:`, error);
    return { rows: [] as Row[], error };
  }
}

function getSafeBridgeConfig() {
  try {
    return getVsolOltBridgeConfig();
  } catch {
    return null;
  }
}

function compareLocation(a: string | null, b: string | null) {
  const first = Number(a ?? "9999");
  const second = Number(b ?? "9999");
  if (first !== second) return first - second;
  return String(a ?? "").localeCompare(String(b ?? ""));
}

export async function collectOnuOverview(): Promise<OnuOverview> {
  const now = new Date();
  const capturedAt = now.toISOString();
  const supabase = createSupabaseServerClient();

  const oltConfigured =
    Boolean(getSafeBridgeConfig()) ||
    Boolean(process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY);

  const [customersRes, devicesRes, sessionsResult, onuDbRes, splitterPortsRes, splittersRes, fdbsRes, snapshotResult] = await Promise.all([
    (async () => {
      const withSplitter = await runQuery(
        supabase
          .from("customers")
          .select(
            "id, full_name, account_number, pppoe_username, status, olt_pon, olt_onu_id, olt_onu_serial, splitter_port_id, plans(plan_name, speed)",
          )
          .neq("status", "deleted")
          .order("full_name", { ascending: true })
          .limit(5000),
        "customers",
      );
      if (!withSplitter.error) return withSplitter;
      return runQuery(
        supabase
          .from("customers")
          .select(
            "id, full_name, account_number, pppoe_username, status, olt_pon, olt_onu_id, olt_onu_serial, plans(plan_name, speed)",
          )
          .neq("status", "deleted")
          .order("full_name", { ascending: true })
          .limit(5000),
        "customers (legacy columns)",
      );
    })(),
    runQuery(
      supabase
        .from("network_devices")
        .select("device_name, management_ip, last_seen, device_type")
        .eq("device_type", "olt")
        .limit(1),
      "network_devices",
    ),
    getActivePPPoESessions()
      .then((sessions) => ({ ok: true as const, sessions }))
      .catch(() => ({ ok: false as const, sessions: [] })),
    (async () => {
      const withDistance = await runQuery(
        supabase
          .from("olt_onus")
          .select("id, serial_number, pon_index, onu_index, distance_m"),
        "olt_onus",
      );
      if (!withDistance.error) return withDistance;
      return runQuery(
        supabase.from("olt_onus").select("id, serial_number, pon_index, onu_index"),
        "olt_onus (legacy columns)",
      );
    })(),
    runQuery(
      supabase
        .from("fiber_splitter_ports")
        .select("id, splitter_id, port_number, customer_id, onu_id"),
      "fiber_splitter_ports",
    ),
    runQuery(supabase.from("fiber_splitters").select("id, code, fdb_id"), "fiber_splitters"),
    runQuery(supabase.from("fiber_fdbs").select("id, code, name"), "fiber_fdbs"),
    (async (): Promise<{ snapshot: VsolOltSnapshot | null; source: "bridge" | "snmp" | null; error: string | null }> => {
      if (!oltConfigured) {
        return { snapshot: null, source: null, error: null };
      }
      try {
        if (getSafeBridgeConfig()) {
          const snapshot = await readVsolOltBridgeSnapshot();
          return { snapshot, source: "bridge", error: null };
        }
        const config = getVsolOltConfig();
        const snapshot = await readVsolOltSnapshot(config);
        return { snapshot, source: "snmp", error: null };
      } catch (error) {
        return {
          snapshot: null,
          source: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    })(),
  ]);

  const customers = customersRes.rows;
  const sessions = sessionsResult.sessions;

  // NAP / FDB lookup from the Fiber Map tables (Phase 1 migration 002).
  type NapEntry = { napFdb: string; napDetail: string };
  const fdbById = new Map<string, Row>();
  for (const fdb of fdbsRes.rows) fdbById.set(String(fdb.id), fdb);
  const splitterById = new Map<string, Row>();
  for (const splitter of splittersRes.rows) splitterById.set(String(splitter.id), splitter);
  const napByPortId = new Map<string, NapEntry>();
  const napByCustomer = new Map<string, NapEntry>();
  const napByOnuDbId = new Map<string, NapEntry>();
  for (const port of splitterPortsRes.rows) {
    const splitter = splitterById.get(String(port.splitter_id));
    const fdb = splitter?.fdb_id ? fdbById.get(String(splitter.fdb_id)) : undefined;
    if (!splitter && !fdb) continue;
    const fdbCode = fdb?.code ? String(fdb.code) : null;
    const fdbName = fdb?.name ? String(fdb.name) : null;
    const napFdb = fdbCode
      ? fdbName && fdbName !== fdbCode
        ? `${fdbCode} · ${fdbName}`
        : fdbCode
      : `Splitter ${String(splitter?.code ?? "")}`;
    const detail = `${String(splitter?.code ?? "Splitter")} port ${String(port.port_number ?? "?")}`;
    const entry: NapEntry = { napFdb, napDetail: detail };
    napByPortId.set(String(port.id), entry);
    if (port.customer_id) napByCustomer.set(String(port.customer_id), entry);
    if (port.onu_id) napByOnuDbId.set(String(port.onu_id), entry);
  }
  // Customers may point at a splitter port directly via splitter_port_id.
  for (const customer of customers) {
    if (!customer.splitter_port_id) continue;
    const entry = napByPortId.get(String(customer.splitter_port_id));
    if (entry) napByCustomer.set(String(customer.id), entry);
  }
  // Distance lookup from olt_onus (distance_m).
  const distanceBySerial = new Map<string, number>();
  const distanceByLocation = new Map<string, number>();
  const onuDbIdBySerial = new Map<string, string>();
  const onuDbIdByLocation = new Map<string, string>();
  for (const row of onuDbRes.rows) {
    const distance = typeof row.distance_m === "number" ? row.distance_m : null;
    const serial = normalizeSerial(row.serial_number);
    const location =
      row.pon_index !== null && row.onu_index !== null
        ? `${String(row.pon_index)}:${String(row.onu_index)}`
        : null;
    if (serial) {
      onuDbIdBySerial.set(serial, String(row.id));
      if (distance !== null) distanceBySerial.set(serial, distance);
    }
    if (location) {
      onuDbIdByLocation.set(location, String(row.id));
      if (distance !== null) distanceByLocation.set(location, distance);
    }
  }

  const snapshot = snapshotResult.snapshot;
  const onus = snapshot?.onus ?? [];

  // An older remote bridge does not include PON transceiver readings. When the
  // server can reach the OLT directly, read them from SNMP as a fallback.
  let ponTransceivers = snapshot?.ponTransceivers ?? [];
  let ponTransceiversError = snapshot?.ponTransceiversError ?? null;
  const directOltConfigured = Boolean(
    process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY,
  );
  if (
    snapshot &&
    snapshotResult.source === "bridge" &&
    !snapshot.ponTransceiversError &&
    ponTransceivers.length === 0 &&
    directOltConfigured
  ) {
    try {
      ponTransceivers = await readVsolPonTransceivers(getVsolOltConfig());
      ponTransceiversError = null;
    } catch (error) {
      ponTransceiversError = error instanceof Error ? error.message : String(error);
    }
  }
  // The same older bridge may also lack ONU distance readings.
  const directDistanceByIndex = new Map<string, number>();
  if (
    snapshot &&
    snapshotResult.source === "bridge" &&
    snapshot.onus.every((onu) => onu.distanceM === null) &&
    directOltConfigured
  ) {
    try {
      const directOnus = await readVsolOnus(getVsolOltConfig());
      for (const onu of directOnus) {
        if (onu.distanceM !== null) directDistanceByIndex.set(onu.index, onu.distanceM);
      }
    } catch {
      // Keep distance empty when the direct SNMP read fails.
    }
  }
  const macLocations = new Map(snapshot?.macLocations ?? []);

  const unmappedCustomers = customers
    .filter(
      (customer) => !customer.olt_pon && !customer.olt_onu_id && !customer.olt_onu_serial,
    )
    .map((customer) => ({
      id: String(customer.id),
      pppoe_username: String(customer.pppoe_username ?? ""),
      olt_pon: customer.olt_pon ?? null,
      olt_onu_id: customer.olt_onu_id ?? null,
      olt_onu_serial: customer.olt_onu_serial ?? null,
    }));
  const macMatches = matchCustomersByPppoeMac(
    unmappedCustomers,
    sessions,
    onus,
    macLocations,
  );

  const customerById = new Map<string, Row>();
  for (const customer of customers) customerById.set(String(customer.id), customer);

  const customerBySerial = new Map<string, Row>();
  const customerByLocation = new Map<string, Row>();
  for (const customer of customers) {
    const serial = normalizeSerial(customer.olt_onu_serial);
    if (serial) customerBySerial.set(serial, customer);
    if (customer.olt_pon && customer.olt_onu_id) {
      customerByLocation.set(`${customer.olt_pon}:${customer.olt_onu_id}`, customer);
    }
  }
  const customerByMacMatch = new Map<string, Row>();
  for (const [customerId, match] of macMatches) {
    const customer = customerById.get(customerId);
    const key = `${match.onu.pon ?? ""}:${match.onu.onuId ?? ""}:${match.onu.serial ?? ""}`;
    if (customer) customerByMacMatch.set(key, customer);
  }

  const onuRows: OnuOverview["onus"] = onus.map((onu) => {
    const serial = normalizeSerial(onu.serial);
    const locationKey = `${onu.pon ?? ""}:${onu.onuId ?? ""}`;
    const matchKey = `${onu.pon ?? ""}:${onu.onuId ?? ""}:${onu.serial ?? ""}`;
    const manualCustomer = serial ? customerBySerial.get(serial) : undefined;
    const locationCustomer = manualCustomer ? undefined : customerByLocation.get(locationKey);
    const macCustomer = manualCustomer || locationCustomer ? undefined : customerByMacMatch.get(matchKey);
    const customer = manualCustomer ?? locationCustomer ?? macCustomer ?? null;

    const rx = onu.rxPowerDbm;
    const signal: OnuSignal =
      rx === null
        ? "unknown"
        : rx <= LOS_SIGNAL_DBM
          ? "los"
          : rx < LOW_SIGNAL_DBM
            ? "low"
            : "ok";
    const status: OnuDeviceStatus =
      rx === null ? "offline" : signal === "los" ? "los" : "online";

    const learnedMacs = getVsolMacAddressesForOnu(onu, macLocations);
    const pppoeMac = customer
      ? getPppoeMacForCustomer(String(customer.pppoe_username ?? ""), sessions)
      : null;
    const normalizedLearned = learnedMacs
      .map((mac) => normalizeMacAddress(mac))
      .filter((mac): mac is string => mac !== null);
    const macAddresses =
      pppoeMac && !normalizedLearned.includes(pppoeMac)
        ? [pppoeMac, ...normalizedLearned]
        : normalizedLearned;

    const onuDbId = serial
      ? onuDbIdBySerial.get(serial) ?? onuDbIdByLocation.get(locationKey) ?? null
      : onuDbIdByLocation.get(locationKey) ?? null;
    const napEntry = customer
      ? napByCustomer.get(String(customer.id)) ??
        (onuDbId ? napByOnuDbId.get(onuDbId) : undefined)
      : onuDbId
        ? napByOnuDbId.get(onuDbId)
        : undefined;
    const distanceM =
      directDistanceByIndex.get(onu.index) ??
      onu.distanceM ??
      (serial
        ? distanceBySerial.get(serial) ?? distanceByLocation.get(locationKey) ?? null
        : distanceByLocation.get(locationKey) ?? null);

    return {
      index: onu.index,
      serial: onu.serial,
      pon: onu.pon,
      onuId: onu.onuId,
      rxPowerDbm: rx,
      txPowerDbm: onu.txPowerDbm,
      status,
      signal,
      customerId: customer ? String(customer.id) : null,
      customerName: customer?.full_name ?? null,
      accountNumber: customer?.account_number ?? null,
      planName: customer?.plans?.plan_name ?? null,
      macAddresses,
      vlan: null,
      mappingMethod: manualCustomer || locationCustomer ? "manual" : macCustomer ? "pppoe_mac" : null,
      napFdb: napEntry?.napFdb ?? null,
      napDetail: napEntry?.napDetail ?? null,
      distanceM,
    };
  });

  onuRows.sort((a, b) => {
    const ponDiff = compareLocation(a.pon, b.pon);
    if (ponDiff !== 0) return ponDiff;
    return compareLocation(a.onuId, b.onuId);
  });

  const rxValues = onuRows
    .map((onu) => onu.rxPowerDbm)
    .filter((value): value is number => value !== null);
  const averageRxDbm = rxValues.length ? round(sum(rxValues) / rxValues.length, 2) : null;

  const ponMap = new Map<
    string,
    { pon: string; total: number; online: number; offline: number; los: number; rx: number[] }
  >();
  for (const onu of onuRows) {
    const key = onu.pon ?? "unknown";
    if (!ponMap.has(key)) {
      ponMap.set(key, { pon: key, total: 0, online: 0, offline: 0, los: 0, rx: [] });
    }
    const port = ponMap.get(key)!;
    port.total += 1;
    if (onu.status === "online") {
      port.online += 1;
      if (onu.rxPowerDbm !== null) port.rx.push(onu.rxPowerDbm);
    } else {
      port.offline += 1;
    }
    if (onu.status === "los") port.los += 1;
  }
  const ponPorts: OnuOverview["ponPorts"] = Array.from(ponMap.values())
    .map((port): OnuOverview["ponPorts"][number] => ({
      pon: port.pon,
      total: port.total,
      online: port.online,
      offline: port.offline,
      los: port.los,
      avgRxDbm: port.rx.length ? round(sum(port.rx) / port.rx.length, 2) : null,
      status:
        port.total > 0 && port.online === 0
          ? "offline"
          : port.offline > 0 || port.los > 0
            ? "warning"
            : "online",
    }))
    .sort((a, b) => a.pon.localeCompare(b.pon, undefined, { numeric: true }));

  const onlineCount = onuRows.filter((onu) => onu.status === "online").length;
  const offlineCount = onuRows.filter((onu) => onu.status === "offline").length;
  const losCount = onuRows.filter((onu) => onu.status === "los").length;
  const lowSignalCount = onuRows.filter((onu) => onu.signal === "low").length;

  const events: OnuOverview["events"] = [];
  if (snapshotResult.error) {
    events.push({
      id: "olt-offline",
      type: "olt_offline",
      label: "OLT Connection Failed",
      target: snapshotResult.error,
      timestamp: capturedAt,
    });
  }
  for (const onu of onuRows) {
    const target =
      onu.serial ?? `PON ${onu.pon ?? "?"}:ONU ${onu.onuId ?? "?"}`;
    if (onu.status === "los") {
      events.push({
        id: `los-${onu.index}`,
        type: "los",
        label: "LOS Detected",
        target: onu.serial ? `${target} · PON ${onu.pon ?? "?"}:${onu.onuId ?? "?"}` : target,
        timestamp: capturedAt,
      });
    } else if (onu.status === "offline") {
      events.push({
        id: `offline-${onu.index}`,
        type: "offline",
        label: "ONU Disconnected",
        target: onu.serial ? `${target} · PON ${onu.pon ?? "?"}:${onu.onuId ?? "?"}` : target,
        timestamp: capturedAt,
      });
    } else if (onu.signal === "low") {
      events.push({
        id: `low-${onu.index}`,
        type: "low_signal",
        label: "Low Optical Signal",
        target: `${target} · Rx ${onu.rxPowerDbm?.toFixed(2) ?? "—"} dBm`,
        timestamp: capturedAt,
      });
    }
  }
  const eventRank = { olt_offline: 0, los: 1, offline: 2, low_signal: 3 } as const;
  events.sort((a, b) => eventRank[a.type] - eventRank[b.type]);

  const device = devicesRes.rows[0];
  const oltIp = device?.management_ip ?? process.env.VSOL_OLT_HOST ?? null;

  const macMatchingMessage = !snapshot
    ? "The OLT snapshot is not available."
    : macLocations.size === 0
      ? sessions.length === 0
        ? "No active MikroTik PPPoE sessions are available to compare."
        : "The VSOL learned-MAC table returned no entries."
      : `Matched ${macMatches.size} customer${macMatches.size === 1 ? "" : "s"} by PPPoE MAC.`;

  return {
    capturedAt,
    olt: {
      status: !oltConfigured ? "not_configured" : snapshot ? "online" : "offline",
      name: device?.device_name ?? "VSOL OLT",
      ip: oltIp,
      source: snapshotResult.source,
      lastSync: snapshot?.capturedAt ?? device?.last_seen ?? null,
      ponPorts: ponPorts.length,
      registeredOnus: onuRows.length,
      onlineOnus: onlineCount,
      error: snapshotResult.error,
    },
    counts: {
      total: onuRows.length,
      online: onlineCount,
      offline: offlineCount,
      los: losCount,
      lowSignal: lowSignalCount,
      onlinePct: onuRows.length > 0 ? round((onlineCount / onuRows.length) * 100, 1) : null,
    },
    ponPorts,
    onus: onuRows,
    events: events.slice(0, 10),
    macMatching: {
      activePppoeSessions: sessions.length,
      learnedMacLocations: macLocations.size,
      matchedCustomers: macMatches.size,
      message: macMatchingMessage,
    },
    ponTransceivers,
    ponTransceiversError,
  };
}
