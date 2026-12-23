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
      return { rows: [] as Row[] };
    }
    return { rows: data ?? [] };
  } catch (error) {
    console.warn(`[ONU Overview] ${label} query threw:`, error);
    return { rows: [] as Row[] };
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

  const [customersRes, devicesRes, sessionsResult, snapshotResult] = await Promise.all([
    runQuery(
      supabase
        .from("customers")
        .select(
          "id, full_name, account_number, pppoe_username, status, olt_pon, olt_onu_id, olt_onu_serial, plans(plan_name, speed)",
        )
        .neq("status", "deleted")
        .order("full_name", { ascending: true })
        .limit(5000),
      "customers",
    ),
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
  const snapshot = snapshotResult.snapshot;
  const onus = snapshot?.onus ?? [];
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
  };
}
