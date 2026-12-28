import * as snmp from "net-snmp";

export const VSOL_OIDS = {
  serial: "1.3.6.1.4.1.37950.1.1.6.1.1.2.1.5",
  txPower: "1.3.6.1.4.1.37950.1.1.6.1.1.3.1.6",
  rxPower: "1.3.6.1.4.1.37950.1.1.6.1.1.3.1.7",
  distance: "1.3.6.1.4.1.37950.1.1.6.1.1.12.1.3",
  ponTransceiverRoot: "1.3.6.1.4.1.37950.1.1.5.10.13.1.1",
  lanMacTableRoot: "1.3.6.1.4.1.37950.1.1.5.10.3.12.1.1",
} as const;

export type VsolOltConfig = {
  host: string;
  community: string;
  port: number;
  version: typeof snmp.Version1 | typeof snmp.Version2c;
  powerScale: number;
  oids: {
    serial: string;
    txPower: string;
    rxPower: string;
    distance: string;
    ponTransceiverRoot: string;
    lanMacTableRoot: string;
  };
};

export type OltOnu = {
  index: string;
  serial: string | null;
  pon: string | null;
  onuId: string | null;
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  distanceM: number | null;
};

export type CustomerOnuMapping = {
  olt_pon: string | null;
  olt_onu_id: string | null;
  olt_onu_serial: string | null;
};

export type VsolOnuLocation = {
  pon: string;
  onuId: string;
};

type CustomerForMacMapping = CustomerOnuMapping & {
  id: string;
  pppoe_username: string;
};

type ActivePppoeSessionMac = {
  name?: string;
  user?: string;
  "caller-id"?: string;
};

export type CustomerOnuMacMatch = {
  onu: OltOnu;
  macAddress: string;
};

export type PonTransceiver = {
  pon: string;
  temperatureC: number | null;
  voltageV: number | null;
  biasMa: number | null;
  txPowerDbm: number | null;
};

export type VsolOltSnapshot = {
  capturedAt: string;
  onus: OltOnu[];
  macLocations: Array<[string, VsolOnuLocation[]]>;
  macLocationsError: string | null;
  ponTransceivers: PonTransceiver[];
  ponTransceiversError: string | null;
};

function readPositiveNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return value;
}

function readOid(name: string, fallback: string): string {
  const value = process.env[name]?.trim() || fallback;
  if (!/^\.?\d+(?:\.\d+)*$/.test(value)) {
    throw new Error(`${name} must be a numeric SNMP OID.`);
  }
  return value.replace(/^\./, "");
}

export function getVsolOltConfig(): VsolOltConfig {
  const host = process.env.VSOL_OLT_HOST?.trim();
  const community = process.env.VSOL_OLT_SNMP_COMMUNITY;

  if (!host || !community) {
    throw new Error(
      "VSOL OLT is not configured. Set VSOL_OLT_HOST and VSOL_OLT_SNMP_COMMUNITY in the server environment.",
    );
  }
  if (/[/\s]/.test(host) || host.includes("://")) {
    throw new Error("VSOL_OLT_HOST must be an IP address or hostname without a URL scheme.");
  }

  const versionName = (process.env.VSOL_OLT_SNMP_VERSION ?? "2c").trim();
  const version =
    versionName === "1"
      ? snmp.Version1
      : versionName === "2c"
        ? snmp.Version2c
        : null;
  if (version === null) {
    throw new Error("VSOL_OLT_SNMP_VERSION must be either 1 or 2c.");
  }

  const port = readPositiveNumber("VSOL_OLT_SNMP_PORT", 161);
  if (!Number.isInteger(port) || port > 65535) {
    throw new Error("VSOL_OLT_SNMP_PORT must be an integer from 1 to 65535.");
  }

  return {
    host,
    community,
    port,
    version,
    powerScale: readPositiveNumber("VSOL_OLT_POWER_SCALE", 0.1),
    oids: {
      serial: readOid("VSOL_OLT_SERIAL_OID", VSOL_OIDS.serial),
      txPower: readOid("VSOL_OLT_TX_POWER_OID", VSOL_OIDS.txPower),
      rxPower: readOid("VSOL_OLT_RX_POWER_OID", VSOL_OIDS.rxPower),
      distance: readOid("VSOL_OLT_DISTANCE_OID", VSOL_OIDS.distance),
      ponTransceiverRoot: readOid(
        "VSOL_OLT_PON_TRANSCEIVER_OID",
        VSOL_OIDS.ponTransceiverRoot,
      ),
      lanMacTableRoot: readOid(
        "VSOL_OLT_LAN_MAC_TABLE_ROOT",
        VSOL_OIDS.lanMacTableRoot,
      ),
    },
  };
}

function varbindValue(value: snmp.Varbind["value"]): string | null {
  if (value === null || value === undefined) return null;
  const text = Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
  return text.replace(/\0/g, "").trim() || null;
}

function macTableValue(value: snmp.Varbind["value"]): string | null {
  if (Buffer.isBuffer(value) && value.length === 6) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, "0"))
      .join(":")
      .toUpperCase();
  }
  return varbindValue(value);
}

export function parseOpticalPowerDbm(value: string | null, scale: number): number | null {
  if (value === null) return null;
  const text = value.trim();
  const dbmMatch = text.match(/(-?(?:\d+(?:\.\d*)?|\.\d+))\s*\(?\s*dBm\s*\)?/i);
  if (dbmMatch) {
    const dbm = Number(dbmMatch[1]);
    return Number.isFinite(dbm) ? Math.round(dbm * 100) / 100 : null;
  }

  const rawMatch = text.match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/);
  if (!rawMatch) return null;
  const raw = Number(text);
  if (!Number.isFinite(raw)) return null;

  if (text.includes(".") && Math.abs(raw) <= 100) {
    return Math.round(raw * 100) / 100;
  }
  return Math.round(raw * scale * 100) / 100;
}

export function parseDistanceMeters(value: string | null): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return null;
  const raw = Number(text);
  // The OLT reports 0 when the ONU is offline or has no ranging value.
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw * 100) / 100;
}

function parseTransceiverNumber(value: string | null): number | null {
  if (value === null) return null;
  const match = value.trim().match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/);
  if (!match) return null;
  const raw = Number(match[0]);
  // The OLT reports 0 when the port has no transceiver reading.
  if (!Number.isFinite(raw) || raw === 0) return null;
  return Math.round(raw * 1000) / 1000;
}

// ponTransceiverEntry columns: 1 PON index, 2 temperature (C), 3 voltage (V),
// 4 bias current (mA), 5 transmit power (dBm).
export function parsePonTransceivers(
  entries: ReadonlyMap<string, string | null>,
): PonTransceiver[] {
  const byPon = new Map<
    string,
    { temperatureC: number | null; voltageV: number | null; biasMa: number | null; txPowerDbm: number | null }
  >();
  for (const [index, value] of entries) {
    const separator = index.indexOf(".");
    if (separator <= 0) continue;
    const column = index.slice(0, separator);
    const pon = index.slice(separator + 1);
    if (!/^\d+$/.test(pon)) continue;
    if (column !== "2" && column !== "3" && column !== "4" && column !== "5") continue;
    const reading = parseTransceiverNumber(value);
    if (reading === null) continue;
    const row = byPon.get(pon) ?? {
      temperatureC: null,
      voltageV: null,
      biasMa: null,
      txPowerDbm: null,
    };
    if (column === "2") row.temperatureC = reading;
    else if (column === "3") row.voltageV = reading;
    else if (column === "4") row.biasMa = reading;
    else row.txPowerDbm = reading;
    byPon.set(pon, row);
  }
  return Array.from(byPon, ([pon, row]) => ({ pon, ...row })).sort((a, b) =>
    a.pon.localeCompare(b.pon, undefined, { numeric: true }),
  );
}

function oidIndex(base: string, oid: string): string | null {
  const prefix = `${base.replace(/^\./, "").replace(/\.$/, "")}.`;
  const normalizedOid = oid.replace(/^\./, "");
  return normalizedOid.startsWith(prefix) ? normalizedOid.slice(prefix.length) : null;
}

export function normalizeMacAddress(value: string | null | undefined): string | null {
  const mac = (value ?? "")
    .split(";")[0]
    .trim()
    .replace(/[\s:.-]/g, "")
    .toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(mac)) return null;
  return mac.match(/.{2}/g)?.join(":") ?? null;
}

function macFromTableIndex(rowIndex: string): string | null {
  const parts = rowIndex.split(".");
  if (
    parts.length < 6 ||
    parts.slice(-6).some((part) => !/^\d+$/.test(part))
  ) {
    return null;
  }

  const bytes = parts.slice(-6).map(Number);
  if (bytes.some((byte) => byte > 255)) return null;
  return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join(":").toUpperCase();
}

function macFromValue(value: string | null): string | null {
  if (!value) return null;

  const patterns = [
    /(?:^|[^0-9a-f])((?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})(?:$|[^0-9a-f])/i,
    /(?:^|[^0-9a-f])((?:[0-9a-f]{2}\.){2}[0-9a-f]{2})(?:$|[^0-9a-f])/i,
    /(?:^|[^0-9a-f])([0-9a-f]{12})(?:$|[^0-9a-f])/i,
    /(?:^|[^0-9a-f])((?:[0-9a-f]{2}\s+){5}[0-9a-f]{2})(?:$|[^0-9a-f])/i,
  ];

  for (const pattern of patterns) {
    const match = value.match(pattern);
    const mac = normalizeMacAddress(match?.[1]);
    if (mac) return mac;
  }

  return null;
}

function locationFromValue(value: string | null): VsolOnuLocation | null {
  if (!value) return null;

  const candidates = [
    /GPON\s*0?\s*\/\s*(\d+)\s*:\s*(\d+)/i,
    /GPON\s*0*(\d+)\s*ONU\s*(\d+)/i,
    /^\s*0\s*\/\s*(\d+)\s*:\s*(\d+)\s*$/,
    /^\s*(\d+)\s*[:/]\s*(\d+)\s*$/,
    /\bPON\s*(\d+)\D+\bONU\s*(\d+)/i,
  ];

  for (const pattern of candidates) {
    const match = value.match(pattern);
    if (!match) continue;

    const pon = Number(match[1]);
    const onuId = Number(match[2]);
    if (Number.isInteger(pon) && pon > 0 && Number.isInteger(onuId) && onuId > 0) {
      return { pon: String(pon), onuId: String(onuId) };
    }
  }

  return null;
}

export function parseVsolLanMacLocations(
  tableRoot: string,
  entries: ReadonlyMap<string, string | null>,
): Map<string, VsolOnuLocation[]> {
  const rows = new Map<
    string,
    { macsFromIndex: Set<string>; values: string[] }
  >();

  for (const [oid, value] of entries) {
    const index = oidIndex(tableRoot, oid) ?? oid;
    const parts = index.split(".");
    if (parts.length < 2 || parts.some((part) => !/^\d+$/.test(part))) continue;

    const rowIndex = parts.slice(1).join(".");
    const row = rows.get(rowIndex) ?? {
      macsFromIndex: new Set<string>(),
      values: [],
    };
    const macFromIndex = macFromTableIndex(rowIndex);
    if (macFromIndex) row.macsFromIndex.add(macFromIndex);
    if (value) row.values.push(value);
    rows.set(rowIndex, row);
  }

  const locations = new Map<string, Map<string, VsolOnuLocation>>();

  for (const row of rows.values()) {
    const macsFromValues = new Set(
      row.values.map(macFromValue).filter((mac): mac is string => mac !== null),
    );
    const macs = macsFromValues.size > 0 ? macsFromValues : row.macsFromIndex;
    const rowLocations = new Map<string, VsolOnuLocation>();

    for (const value of row.values) {
      const location = locationFromValue(value);
      if (location) rowLocations.set(`${location.pon}:${location.onuId}`, location);
    }

    if (macs.size !== 1 || rowLocations.size === 0) continue;

    const [mac] = macs;
    const macLocations = locations.get(mac) ?? new Map<string, VsolOnuLocation>();
    for (const [key, location] of rowLocations) {
      macLocations.set(key, location);
    }
    locations.set(mac, macLocations);
  }

  return new Map(
    Array.from(locations, ([mac, macLocations]) => [
      mac,
      Array.from(macLocations.values()),
    ]),
  );
}

export function matchCustomersByPppoeMac(
  customers: CustomerForMacMapping[],
  sessions: ActivePppoeSessionMac[],
  onus: OltOnu[],
  macLocations: ReadonlyMap<string, VsolOnuLocation[]>,
): Map<string, CustomerOnuMacMatch> {
  const candidates: Array<{ customerId: string; mac: string; onu: OltOnu }> = [];

  for (const customer of customers) {
    const mac = getPppoeMacForCustomer(customer.pppoe_username, sessions);
    if (!mac) continue;

    const locations = macLocations.get(mac);
    if (!locations || locations.length !== 1) continue;

    const matches = onus.filter(
      (onu) => onu.pon === locations[0].pon && onu.onuId === locations[0].onuId,
    );
    if (matches.length !== 1) continue;

    candidates.push({ customerId: customer.id, mac, onu: matches[0] });
  }

  const macCounts = new Map<string, number>();
  for (const candidate of candidates) {
    macCounts.set(candidate.mac, (macCounts.get(candidate.mac) ?? 0) + 1);
  }

  return new Map(
    candidates
      .filter((candidate) => macCounts.get(candidate.mac) === 1)
      .map((candidate) => [
        candidate.customerId,
        { onu: candidate.onu, macAddress: candidate.mac },
      ]),
  );
}

export function getPppoeMacForCustomer(
  pppoeUsername: string,
  sessions: ActivePppoeSessionMac[],
): string | null {
  const username = pppoeUsername.trim().toLowerCase();
  const customerSessions = sessions.filter(
    (session) =>
      session.name?.trim().toLowerCase() === username ||
      session.user?.trim().toLowerCase() === username,
  );
  if (customerSessions.length !== 1) return null;

  return normalizeMacAddress(customerSessions[0]["caller-id"]);
}

export function getVsolMacAddressesForOnu(
  onu: Pick<OltOnu, "pon" | "onuId"> | null,
  macLocations: ReadonlyMap<string, VsolOnuLocation[]>,
): string[] {
  if (!onu?.pon || !onu.onuId) return [];

  return Array.from(macLocations)
    .filter(([, locations]) =>
      locations.some(
        (location) => location.pon === onu.pon && location.onuId === onu.onuId,
      ),
    )
    .map(([mac]) => mac)
    .sort();
}

function getLocation(index: string): { pon: string | null; onuId: string | null } {
  const parts = index.split(".");
  if (parts.some((part) => !/^\d+$/.test(part))) {
    return { pon: null, onuId: null };
  }
  if (parts.length === 1) return { pon: "1", onuId: parts[0] };
  return { pon: parts[parts.length - 2], onuId: parts[parts.length - 1] };
}

export function matchOnuForCustomer(
  customer: CustomerOnuMapping,
  onus: OltOnu[],
): OltOnu | null {
  const serial = normalizeSerial(customer.olt_onu_serial);
  if (serial) {
    const serialMatch = onus.find((onu) => normalizeSerial(onu.serial) === serial);
    if (serialMatch) return serialMatch;
  }

  const pon = customer.olt_pon?.trim();
  const onuId = customer.olt_onu_id?.trim();
  if (!pon || !onuId) return null;

  return onus.find((onu) => onu.pon === pon && onu.onuId === onuId) ?? null;
}

export async function testVsolOltConnection(config: VsolOltConfig): Promise<void> {
  const session = snmp.createSession(config.host, config.community, {
    version: config.version,
    port: config.port,
    timeout: 12000,
    retries: 1,
  });

  try {
    await new Promise<void>((resolve, reject) => {
      session.get(["1.3.6.1.2.1.1.1.0"], (error, varbinds) => {
        if (error) {
          reject(connectionTestError(error));
          return;
        }

        const sysDescr = varbinds?.[0];
        if (!sysDescr) {
          reject(new Error("SNMP connection test returned no response."));
          return;
        }
        if (snmp.isVarbindError(sysDescr)) {
          reject(new Error(`SNMP connection test failed: ${snmp.varbindError(sysDescr)}`));
          return;
        }
        if (varbindValue(sysDescr.value) === null) {
          reject(new Error("SNMP connection test returned an empty system description."));
          return;
        }
        resolve();
      });
    });
  } finally {
    session.close();
  }
}

export type VsolOltBridgeConfig = {
  url: string;
  token: string | null;
};

export function getVsolOltBridgeConfig(): VsolOltBridgeConfig | null {
  const raw = process.env.OLT_BRIDGE_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("OLT_BRIDGE_URL must be a valid URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("OLT_BRIDGE_URL must start with http:// or https://.");
  }
  return {
    url: url.toString().replace(/\/$/, ""),
    token: process.env.OLT_BRIDGE_TOKEN?.trim() || null,
  };
}

async function fetchOltBridge(
  bridge: VsolOltBridgeConfig,
  path: string,
): Promise<Response> {
  const query = bridge.token ? `?token=${encodeURIComponent(bridge.token)}` : "";
  try {
    return await fetch(`${bridge.url}${path}${query}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not reach the remote OLT bridge: ${message}`);
  }
}

async function oltBridgeError(response: Response, fallback: string): Promise<Error> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === "string" && payload.error.trim()) {
      return new Error(payload.error);
    }
  } catch {
    // The bridge did not return JSON.
  }
  return new Error(`${fallback} (HTTP ${response.status}).`);
}

export async function testVsolOltBridgeConnection(): Promise<void> {
  const bridge = getVsolOltBridgeConfig();
  if (!bridge) throw new Error("OLT_BRIDGE_URL is not configured.");
  const response = await fetchOltBridge(bridge, "/test");
  if (!response.ok) {
    throw await oltBridgeError(response, "OLT bridge connection test failed");
  }
}

export async function readVsolOltBridgeSnapshot(): Promise<VsolOltSnapshot> {
  const bridge = getVsolOltBridgeConfig();
  if (!bridge) throw new Error("OLT_BRIDGE_URL is not configured.");
  const response = await fetchOltBridge(bridge, "/snapshot");
  if (!response.ok) {
    throw await oltBridgeError(response, "OLT bridge could not read the OLT");
  }
  return parseVsolOltSnapshot(await response.json());
}

function connectionTestError(error: Error): Error {
  if (/timed?\s*out|timeout/i.test(error.message)) {
    return new Error(
      "SNMP connection test timed out. Check the OLT address, UDP port, SNMP version/community, and allowed manager IP.",
    );
  }
  return new Error(`SNMP connection test failed: ${error.message}`);
}

export function normalizeSerial(value: string | null | undefined): string {
  return (value ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
}

function walkSubtree(
  session: snmp.Session,
  base: string,
  decodeMacValues = false,
): Promise<Map<string, string | null>> {
  return new Promise((resolve, reject) => {
    const values = new Map<string, string | null>();
    session.subtree(
      base,
      20,
      (varbinds) => {
        for (const varbind of varbinds) {
          if (snmp.isVarbindError(varbind)) {
            reject(new Error(`${base}: ${snmp.varbindError(varbind)}`));
            return true;
          }
          const index = oidIndex(base, varbind.oid);
          if (index !== null) {
            values.set(index, decodeMacValues ? macTableValue(varbind.value) : varbindValue(varbind.value));
          }
        }
      },
      (error) => {
        if (error) reject(error);
        else resolve(values);
      },
    );
  });
}

export async function readVsolLanMacLocations(
  config: VsolOltConfig,
): Promise<Map<string, VsolOnuLocation[]>> {
  const session = snmp.createSession(config.host, config.community, {
    version: config.version,
    port: config.port,
    timeout: 12000,
    retries: 1,
  });

  try {
    const entries = await walkSubtree(
      session,
      config.oids.lanMacTableRoot,
      true,
    );
    return parseVsolLanMacLocations(config.oids.lanMacTableRoot, entries);
  } finally {
    session.close();
  }
}

export async function readVsolPonTransceivers(
  config: VsolOltConfig,
): Promise<PonTransceiver[]> {
  const session = snmp.createSession(config.host, config.community, {
    version: config.version,
    port: config.port,
    timeout: 12000,
    retries: 1,
  });

  try {
    const entries = await walkSubtree(session, config.oids.ponTransceiverRoot);
    return parsePonTransceivers(entries);
  } finally {
    session.close();
  }
}

export async function readVsolOnus(config: VsolOltConfig): Promise<OltOnu[]> {
  const session = snmp.createSession(config.host, config.community, {
    version: config.version,
    port: config.port,
    timeout: 12000,
    retries: 1,
  });

  try {
    // The VSOL OLT drops requests when several SNMP walks run at the same
    // time, so walk the tables one after another.
    const serials = await walkSubtree(session, config.oids.serial);
    const rxValues = await walkSubtree(session, config.oids.rxPower);
    const txValues = await walkSubtree(session, config.oids.txPower);
    // Distance is optional: an OLT firmware may not have the RTT table.
    let distanceValues = new Map<string, string | null>();
    try {
      distanceValues = await walkSubtree(session, config.oids.distance);
    } catch {
      distanceValues = new Map();
    }

    const indices = new Set([
      ...serials.keys(),
      ...rxValues.keys(),
      ...txValues.keys(),
      ...distanceValues.keys(),
    ]);

    return Array.from(indices, (index) => {
      const location = getLocation(index);
      return {
        index,
        serial: serials.get(index) ?? null,
        ...location,
        rxPowerDbm: parseOpticalPowerDbm(
          rxValues.get(index) ?? null,
          config.powerScale,
        ),
        txPowerDbm: parseOpticalPowerDbm(
          txValues.get(index) ?? null,
          config.powerScale,
        ),
        distanceM: parseDistanceMeters(distanceValues.get(index) ?? null),
      };
    });
  } finally {
    session.close();
  }
}

export async function readVsolOltSnapshot(
  config: VsolOltConfig,
): Promise<VsolOltSnapshot> {
  const onus = await readVsolOnus(config);
  let macLocations: Array<[string, VsolOnuLocation[]]> = [];
  let macLocationsError: string | null = null;
  try {
    macLocations = Array.from(await readVsolLanMacLocations(config));
  } catch (error) {
    macLocationsError = errorMessage(error);
  }
  let ponTransceivers: PonTransceiver[] = [];
  let ponTransceiversError: string | null = null;
  try {
    ponTransceivers = await readVsolPonTransceivers(config);
  } catch (error) {
    ponTransceiversError = errorMessage(error);
  }

  return {
    capturedAt: new Date().toISOString(),
    onus,
    macLocations,
    macLocationsError,
    ponTransceivers,
    ponTransceiversError,
  };
}

export function parseVsolOltSnapshot(value: unknown): VsolOltSnapshot {
  if (!value || typeof value !== "object") {
    throw new Error("The local OLT connector returned an invalid snapshot.");
  }

  const snapshot = value as Record<string, unknown>;
  if (
    typeof snapshot.capturedAt !== "string" ||
    !Number.isFinite(Date.parse(snapshot.capturedAt)) ||
    !Array.isArray(snapshot.onus) ||
    snapshot.onus.length > 10000 ||
    !Array.isArray(snapshot.macLocations) ||
    snapshot.macLocations.length > 50000 ||
    !isNullableString(snapshot.macLocationsError)
  ) {
    throw new Error("The local OLT connector returned an invalid snapshot.");
  }

  const onus = snapshot.onus.map((value): OltOnu => {
    if (!value || typeof value !== "object") {
      throw new Error("The local OLT connector returned an invalid ONU entry.");
    }

    const onu = value as Record<string, unknown>;
    const distanceM = onu.distanceM === undefined ? null : onu.distanceM;
    if (
      typeof onu.index !== "string" ||
      !/^\d+(?:\.\d+)*$/.test(onu.index) ||
      !isNullableString(onu.serial) ||
      !isNullableString(onu.pon) ||
      !isNullableString(onu.onuId) ||
      !isNullableFiniteNumber(onu.rxPowerDbm) ||
      !isNullableFiniteNumber(onu.txPowerDbm) ||
      !isNullableFiniteNumber(distanceM)
    ) {
      throw new Error("The local OLT connector returned an invalid ONU entry.");
    }

    return {
      index: onu.index,
      serial: onu.serial,
      pon: onu.pon,
      onuId: onu.onuId,
      rxPowerDbm: onu.rxPowerDbm,
      txPowerDbm: onu.txPowerDbm,
      distanceM,
    };
  });

  const macLocations = snapshot.macLocations.map((entry): [string, VsolOnuLocation[]] => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") {
      throw new Error("The local OLT connector returned an invalid MAC entry.");
    }
    const mac = normalizeMacAddress(entry[0]);
    if (!mac || !Array.isArray(entry[1])) {
      throw new Error("The local OLT connector returned an invalid MAC entry.");
    }
    const locations = entry[1].map((location): VsolOnuLocation => {
      if (
        !location ||
        typeof location !== "object" ||
        typeof (location as Record<string, unknown>).pon !== "string" ||
        typeof (location as Record<string, unknown>).onuId !== "string"
      ) {
        throw new Error("The local OLT connector returned an invalid MAC location.");
      }
      const { pon, onuId } = location as VsolOnuLocation;
      if (!/^\d+$/.test(pon) || !/^\d+$/.test(onuId)) {
        throw new Error("The local OLT connector returned an invalid MAC location.");
      }
      return { pon, onuId };
    });
    return [mac, locations];
  });

  const rawTransceivers = snapshot.ponTransceivers ?? [];
  if (!Array.isArray(rawTransceivers)) {
    throw new Error("The local OLT connector returned an invalid snapshot.");
  }
  const rawTransceiversError = snapshot.ponTransceiversError ?? null;
  if (!isNullableString(rawTransceiversError)) {
    throw new Error("The local OLT connector returned an invalid snapshot.");
  }
  const ponTransceivers = rawTransceivers.map((value): PonTransceiver => {
    if (!value || typeof value !== "object") {
      throw new Error("The local OLT connector returned an invalid PON entry.");
    }
    const pon = value as Record<string, unknown>;
    if (
      typeof pon.pon !== "string" ||
      !/^\d+$/.test(pon.pon) ||
      !isNullableFiniteNumber(pon.temperatureC) ||
      !isNullableFiniteNumber(pon.voltageV) ||
      !isNullableFiniteNumber(pon.biasMa) ||
      !isNullableFiniteNumber(pon.txPowerDbm)
    ) {
      throw new Error("The local OLT connector returned an invalid PON entry.");
    }
    return {
      pon: pon.pon,
      temperatureC: pon.temperatureC,
      voltageV: pon.voltageV,
      biasMa: pon.biasMa,
      txPowerDbm: pon.txPowerDbm,
    };
  });

  return {
    capturedAt: snapshot.capturedAt,
    onus,
    macLocations,
    macLocationsError: snapshot.macLocationsError,
    ponTransceivers,
    ponTransceiversError: rawTransceiversError,
  };
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
