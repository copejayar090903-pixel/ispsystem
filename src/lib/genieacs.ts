import type {
  AcsAdapterInfo,
  AcsAdapterState,
  AcsCompatibility,
  AcsConnectionStatus,
  AcsDataModel,
  AcsDiscoveredInfo,
  AcsEffectiveMode,
  AcsRequestedMode,
  AcsVendorProfile,
} from "./genieacs-types";

// ---------------------------------------------------------------------------
// Config (server-side only). Credentials stay in env and are never returned.
// ---------------------------------------------------------------------------

export type GenieacsConfig = AcsAdapterInfo & {
  nbiUrl: string | null;
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
};

function parseRequestedMode(raw: string | undefined): AcsRequestedMode {
  const value = (raw ?? "auto").trim().toLowerCase();
  if (value === "mock" || value === "live") return value;
  return "auto";
}

export function getGenieacsConfig(): GenieacsConfig {
  const requestedMode = parseRequestedMode(process.env.GENIEACS_MODE);
  const nbiUrl = (process.env.GENIEACS_NBI_URL ?? "").trim().replace(/\/+$/, "") || null;
  const bearerToken = (process.env.GENIEACS_NBI_TOKEN ?? "").trim() || null;
  const basicUsername = (process.env.GENIEACS_NBI_USERNAME ?? "").trim() || null;
  const basicPassword = process.env.GENIEACS_NBI_PASSWORD ?? null;
  const parsedTimeout = Number(process.env.GENIEACS_REQUEST_TIMEOUT_MS ?? 10000);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 ? parsedTimeout : 10000;

  const mode: AcsEffectiveMode =
    requestedMode === "mock" ? "mock" : requestedMode === "live" ? "live" : nbiUrl ? "live" : "mock";

  let baseUrlHost: string | null = null;
  if (nbiUrl) {
    try {
      baseUrlHost = new URL(nbiUrl).host;
    } catch {
      baseUrlHost = null;
    }
  }

  return {
    requestedMode,
    mode,
    configured: mode === "mock" ? true : Boolean(nbiUrl && baseUrlHost),
    baseUrlHost,
    hasAuth: Boolean(bearerToken || (basicUsername && basicPassword)),
    timeoutMs,
    nbiUrl,
    bearerToken,
    basicUsername,
    basicPassword,
  };
}

export function getAcsInformUrl(): string | null {
  const value = (process.env.GENIEACS_ACS_URL ?? process.env.ACS_INFORM_URL ?? "").trim();
  return value || null;
}

export function getAcsAdapterInfo(config: GenieacsConfig = getGenieacsConfig()): AcsAdapterInfo {
  return {
    requestedMode: config.requestedMode,
    mode: config.mode,
    configured: config.configured,
    baseUrlHost: config.baseUrlHost,
    hasAuth: config.hasAuth,
    timeoutMs: config.timeoutMs,
  };
}

export class GenieacsError extends Error {
  state: AcsAdapterState;
  status: number | null;

  constructor(message: string, state: AcsAdapterState, status: number | null = null) {
    super(message);
    this.name = "GenieacsError";
    this.state = state;
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// TR-069 discovery helpers (supports TR-098 InternetGatewayDevice and TR-181 Device)
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_PATTERN = /(passphrase|password|presharedkey|psk|wepkey|secret)/i;

export function isSensitiveParameter(path: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(path);
}

function asScalar(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function toIso(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

type DeviceIdBlock = {
  _Manufacturer?: unknown;
  _OUI?: unknown;
  _ProductClass?: unknown;
  _SerialNumber?: unknown;
  _FirmwareVersion?: unknown;
};

function getDeviceIdBlock(doc: Record<string, unknown>): DeviceIdBlock {
  const block = doc._deviceId;
  if (!block || typeof block !== "object") return {};
  return block as DeviceIdBlock;
}

function detectDataModel(keys: string[]): AcsDataModel | null {
  const hasTr098 = keys.some((key) => key.startsWith("InternetGatewayDevice."));
  const hasTr181 = keys.some((key) => key.startsWith("Device."));
  if (hasTr098 && hasTr181) return "hybrid";
  if (hasTr098) return "TR-098";
  if (hasTr181) return "TR-181";
  return null;
}

function isIpv4Like(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed)) return false;
  if (trimmed.startsWith("0.")) return false;
  return trimmed.split(".").every((part) => Number(part) >= 0 && Number(part) <= 255);
}

function findWifiPaths(keys: string[], params: Record<string, string>): AcsDiscoveredInfo["wifiPaths"] {
  const existingKeyPaths = keys.filter((key) => isSensitiveParameter(key) && /(WLAN|WiFi|WLan)/i.test(key)).sort();

  const ssidCandidates = keys
    .filter((key) => /(^|\.)SSID$/.test(key) && !/Alias$/i.test(key))
    .filter((key) => /(WLANConfiguration\.\d+\.SSID$|Device\.WiFi\.SSID\.\d+\.SSID$)/.test(key))
    .sort((a, b) => {
      const aIdx = Number(a.match(/(\d+)/)?.[1] ?? 999);
      const bIdx = Number(b.match(/(\d+)/)?.[1] ?? 999);
      return aIdx - bIdx;
    });

  let ssidPath: string | null = ssidCandidates[0] ?? null;
  if (!ssidPath && params["InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID"] !== undefined) {
    ssidPath = "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID";
  }

  let passwordPath: string | null = null;
  if (ssidPath) {
    const base = ssidPath.replace(/\.SSID$/, "");
    const tr098Candidates = [`${base}.KeyPassphrase`, `${base}.PreSharedKey.1.KeyPassphrase`, `${base}.KeyPassphrase.1`];
    for (const candidate of tr098Candidates) {
      if (params[candidate] !== undefined) {
        passwordPath = candidate;
        break;
      }
    }
    if (!passwordPath && /WLANConfiguration\.\d+$/.test(base)) {
      passwordPath = `${base}.KeyPassphrase`;
    }
    if (!passwordPath) {
      const ssidIndex = ssidPath.match(/Device\.WiFi\.SSID\.(\d+)\.SSID$/)?.[1];
      if (ssidIndex) {
        const apCandidates = existingKeyPaths.filter((key) =>
          /^Device\.WiFi\.AccessPoint\.\d+\.Security\.KeyPassphrase$/.test(key),
        );
        const matching = apCandidates.find((key) => key.includes(`.AccessPoint.${ssidIndex}.`)) ?? apCandidates[0];
        passwordPath = matching ?? `Device.WiFi.AccessPoint.${ssidIndex}.Security.KeyPassphrase`;
      }
    }
  }

  return { ssidPath, passwordPath, existingKeyPaths };
}

/**
 * Inspect a flat GenieACS device document and discover the data model and
 * common parameters. No vendor-specific path is assumed if it is not present.
 */
export function discoverDevice(doc: Record<string, unknown>): AcsDiscoveredInfo {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key.startsWith("_") || key.startsWith("__mock")) continue;
    const scalar = asScalar(value);
    if (scalar !== null) params[key] = scalar;
  }
  const keys = Object.keys(params);
  const dataModel = detectDataModel(keys);
  const root = dataModel === "TR-181" ? "Device." : dataModel === "TR-098" ? "InternetGatewayDevice." : null;
  const devId = getDeviceIdBlock(doc);

  const pickParam = (relative: string): string | null => {
    if (root && params[`${root}${relative}`] !== undefined) return params[`${root}${relative}`];
    const match = keys.find((key) => key.endsWith(`.${relative}`));
    return match ? params[match] : null;
  };

  const manufacturer = pickParam("DeviceInfo.Manufacturer") ?? asScalar(devId._Manufacturer);
  const oui = asScalar(devId._OUI);
  const productClass = asScalar(devId._ProductClass);
  const model = pickParam("DeviceInfo.ModelName") ?? productClass;
  const serialNumber = pickParam("DeviceInfo.SerialNumber") ?? asScalar(devId._SerialNumber);
  const firmwareVersion = pickParam("DeviceInfo.SoftwareVersion") ?? asScalar(devId._FirmwareVersion);
  const hardwareVersion = pickParam("DeviceInfo.HardwareVersion");

  // WAN IP: prefer an external/PPP internet address, never a LAN address.
  const ipKeys = keys.filter((key) => /\.(ExternalIPAddress|IPAddress)$/.test(key));
  const externalKey = ipKeys.find(
    (key) => /ExternalIPAddress$/.test(key) && isIpv4Like(params[key]) && !/LAN/i.test(key),
  );
  const wanKey = ipKeys.find(
    (key) =>
      /IPv4Address\.\d+\.IPAddress$/.test(key) &&
      isIpv4Like(params[key]) &&
      /(WAN|PPP|IP\.Interface)/i.test(key) &&
      !/LAN/i.test(key),
  );
  const wanIp = externalKey ? params[externalKey] : wanKey ? params[wanKey] : null;

  const statusKey = keys.find((key) => /(WAN.*ConnectionStatus|PPP\.Interface\.\d+\.Status)$/.test(key));
  let wanStatus = statusKey ? params[statusKey] : null;
  if (!wanStatus) {
    const enableKey = keys.find((key) => /(WAN.*Connection.*Enable$|WANPPPConnection.*Enable$)/.test(key));
    if (enableKey) wanStatus = params[enableKey] === "1" || params[enableKey] === "true" ? "enabled" : "disabled";
  }

  const wifiPaths = findWifiPaths(keys, params);
  const wifiSsid = wifiPaths.ssidPath ? params[wifiPaths.ssidPath] ?? null : null;

  const diagnosticCandidates = [
    ...(root ? [`${root}DeviceInfo.Manufacturer`, `${root}DeviceInfo.ModelName`, `${root}DeviceInfo.SerialNumber`, `${root}DeviceInfo.SoftwareVersion`] : []),
    ...ipKeys.filter((key) => !/LAN/i.test(key)),
    ...(statusKey ? [statusKey] : []),
    ...(wifiPaths.ssidPath ? [wifiPaths.ssidPath] : []),
    ...wifiPaths.existingKeyPaths,
  ];
  const diagnosticPaths = Array.from(new Set(diagnosticCandidates.filter((key) => params[key] !== undefined))).slice(0, 12);

  return {
    dataModel,
    manufacturer,
    oui,
    productClass,
    model,
    serialNumber,
    firmwareVersion,
    hardwareVersion,
    wanIp,
    wanStatus,
    wifiSsid,
    lastInform: toIso(doc._lastInform),
    wifiPaths,
    diagnosticPaths,
    parameterCount: keys.length,
  };
}

export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

export function selectVendorProfile(
  profiles: AcsVendorProfile[],
  discovered: Pick<AcsDiscoveredInfo, "manufacturer" | "model" | "dataModel">,
): AcsVendorProfile | null {
  if (profiles.length === 0) return null;
  const manufacturer = (discovered.manufacturer ?? "").toLowerCase();
  const model = (discovered.model ?? "").toLowerCase();
  const dataModel = discovered.dataModel ?? null;

  const scored = profiles
    .map((profile) => {
      const vendor = profile.vendor.toLowerCase();
      const modelPattern = profile.model_pattern.trim();
      const isGeneric = vendor === "generic";
      const vendorMatch = !isGeneric && (manufacturer === vendor || manufacturer.includes(vendor) || vendor.includes(manufacturer));
      if (!vendorMatch && !isGeneric) return null;
      const pattern = modelPattern === "*" ? null : globToRegExp(modelPattern);
      const modelMatch = pattern ? pattern.test(model) : true;
      if (!modelMatch) return null;
      let score = 0;
      if (vendorMatch) score += 10;
      if (modelMatch && pattern) score += 5;
      if (dataModel && profile.data_model === dataModel) score += 3;
      else if (profile.data_model === "hybrid") score += 1;
      return { profile, score };
    })
    .filter((entry): entry is { profile: AcsVendorProfile; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.profile ?? null;
}

export function determineCompatibility(
  discovered: Pick<AcsDiscoveredInfo, "dataModel" | "manufacturer" | "model" | "serialNumber" | "wifiPaths" | "parameterCount">,
  profile: AcsVendorProfile | null,
): AcsCompatibility {
  const identified = Boolean(discovered.manufacturer || discovered.model || discovered.serialNumber);
  if (!discovered.dataModel || (!identified && discovered.parameterCount === 0)) {
    return "unsupported";
  }
  if (!identified) return "unknown";
  if (profile && !profile.supports_reboot && !profile.supports_wifi) return "partial";
  if (!profile && !discovered.wifiPaths.ssidPath) return "partial";
  if (discovered.wifiPaths.ssidPath && discovered.wifiPaths.passwordPath) {
    return profile && !profile.supports_wifi ? "partial" : "compatible";
  }
  return "partial";
}

export function determineConnectionStatus(lastInform: string | null, now = Date.now()): AcsConnectionStatus {
  if (!lastInform) return "unknown";
  const time = new Date(lastInform).getTime();
  if (Number.isNaN(time)) return "unknown";
  const age = now - time;
  if (age <= 10 * 60 * 1000) return "online";
  if (age <= 24 * 60 * 60 * 1000) return "stale";
  return "offline";
}

export function redactParameters(params: Record<string, string>): Record<string, string> {
  const redacted: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    redacted[key] = isSensitiveParameter(key) ? "***" : value;
  }
  return redacted;
}

export function extractParameters(doc: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key.startsWith("_")) continue;
    const scalar = asScalar(value);
    if (scalar !== null) params[key] = scalar;
  }
  return params;
}

// ---------------------------------------------------------------------------
// Mock NBI store (development / demo mode). Kept in memory per server process.
// ---------------------------------------------------------------------------

type MockDeviceState = "online" | "stale" | "offline" | "unsupported";

type MockDoc = Record<string, unknown> & {
  _id: string;
  _mockState?: MockDeviceState;
};

function buildMockSeed(): MockDoc[] {
  return [
    {
      _id: "VSOL-DEADBEEF0001",
      _mockState: "online",
      _deviceId: {
        _Manufacturer: "VSOL",
        _OUI: "001122",
        _ProductClass: "V1600G-1G",
        _SerialNumber: "VSOL24010001",
      },
      "InternetGatewayDevice.DeviceInfo.Manufacturer": "VSOL",
      "InternetGatewayDevice.DeviceInfo.ModelName": "V1600G-1G",
      "InternetGatewayDevice.DeviceInfo.SerialNumber": "VSOL24010001",
      "InternetGatewayDevice.DeviceInfo.SoftwareVersion": "V1.0.5",
      "InternetGatewayDevice.DeviceInfo.HardwareVersion": "V1.0",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username": "cust11",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress": "10.10.20.101",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ConnectionStatus": "Connected",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID": "DevCop-Customer11",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase": "mock-pass-11",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.Enable": "1",
    },
    {
      _id: "HUAWEI-48575443A1B2C003",
      _mockState: "online",
      _deviceId: {
        _Manufacturer: "Huawei",
        _OUI: "485754",
        _ProductClass: "HG8245H",
        _SerialNumber: "48575443A1B2C003",
      },
      "InternetGatewayDevice.DeviceInfo.Manufacturer": "Huawei",
      "InternetGatewayDevice.DeviceInfo.ModelName": "HG8245H",
      "InternetGatewayDevice.DeviceInfo.SerialNumber": "48575443A1B2C003",
      "InternetGatewayDevice.DeviceInfo.SoftwareVersion": "V3R017C10S115",
      "InternetGatewayDevice.DeviceInfo.HardwareVersion": "V1.0",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username": "customer24",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress": "10.10.20.102",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ConnectionStatus": "Connected",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID": "Huawei-Cust24",
      "InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase": "mock-pass-24",
    },
    {
      _id: "ZTE-ZTEGC8D1E2F3004",
      _mockState: "online",
      _deviceId: {
        _Manufacturer: "ZTE",
        _OUI: "4C09B4",
        _ProductClass: "F670L",
        _SerialNumber: "ZTEGC8D1E2F3004",
      },
      "Device.DeviceInfo.Manufacturer": "ZTE",
      "Device.DeviceInfo.ModelName": "F670L",
      "Device.DeviceInfo.SerialNumber": "ZTEGC8D1E2F3004",
      "Device.DeviceInfo.SoftwareVersion": "V1.2.0P3N6",
      "Device.DeviceInfo.HardwareVersion": "V1.1",
      "Device.PPP.Interface.1.Username": "cust30",
      "Device.PPP.Interface.1.Status": "Connected",
      "Device.IP.Interface.2.IPv4Address.1.IPAddress": "10.10.20.103",
      "Device.WiFi.SSID.1.SSID": "ZTE-Home-30",
      "Device.WiFi.AccessPoint.1.Security.KeyPassphrase": "mock-pass-30",
    },
    {
      _id: "FIBERHOME-FHTT5A6B7C8D005",
      _mockState: "stale",
      _deviceId: {
        _Manufacturer: "FiberHome",
        _OUI: "F8A2D6",
        _ProductClass: "AN5506-04-FA",
        _SerialNumber: "FHTT5A6B7C8D005",
      },
      "InternetGatewayDevice.DeviceInfo.Manufacturer": "FiberHome",
      "InternetGatewayDevice.DeviceInfo.ModelName": "AN5506-04-FA",
      "InternetGatewayDevice.DeviceInfo.SerialNumber": "FHTT5A6B7C8D005",
      "InternetGatewayDevice.DeviceInfo.SoftwareVersion": "RP2631",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.Username": "cust40",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress": "10.10.20.104",
      "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ConnectionStatus": "Connected",
    },
    {
      _id: "OLD-ONU-0006",
      _mockState: "unsupported",
      _deviceId: {
        _Manufacturer: "Unknown",
        _OUI: "000000",
        _ProductClass: "Legacy-Bridge",
        _SerialNumber: "OLDONU000006",
      },
    },
  ];
}

const globalMock = globalThis as unknown as { __genieacsMockDevices?: Map<string, MockDoc> };

function getMockStore(): Map<string, MockDoc> {
  if (!globalMock.__genieacsMockDevices) {
    const store = new Map<string, MockDoc>();
    for (const doc of buildMockSeed()) store.set(doc._id, doc);
    globalMock.__genieacsMockDevices = store;
  }
  return globalMock.__genieacsMockDevices;
}

function snapshotMockDoc(doc: MockDoc): Record<string, unknown> {
  const now = Date.now();
  const state = doc._mockState ?? "online";
  const lastInform =
    state === "online"
      ? new Date(now).toISOString()
      : state === "stale"
        ? new Date(now - 2 * 60 * 60 * 1000).toISOString()
        : new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString();
  return { ...doc, _lastInform: lastInform };
}

// ---------------------------------------------------------------------------
// NBI client (mock + live)
// ---------------------------------------------------------------------------

async function nbiRequest(
  config: GenieacsConfig,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<unknown> {
  if (!config.nbiUrl) {
    throw new GenieacsError(
      "GenieACS NBI URL is not configured. Set GENIEACS_NBI_URL or use GENIEACS_MODE=mock.",
      "not_configured",
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (config.bearerToken) {
    headers.Authorization = `Bearer ${config.bearerToken}`;
  } else if (config.basicUsername && config.basicPassword) {
    headers.Authorization = `Basic ${Buffer.from(`${config.basicUsername}:${config.basicPassword}`).toString("base64")}`;
  }

  try {
    const response = await fetch(`${config.nbiUrl}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
      cache: "no-store",
    });

    if (response.status === 401 || response.status === 403) {
      throw new GenieacsError("GenieACS NBI rejected the credentials.", "auth_failed", response.status);
    }
    if (response.status === 404) {
      const text = await response.text().catch(() => "");
      throw new GenieacsError(text || "GenieACS NBI resource was not found.", "unsupported", 404);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new GenieacsError(
        `GenieACS NBI returned HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}.`,
        "error",
        response.status,
      );
    }
    const text = await response.text().catch(() => "");
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (error) {
    if (error instanceof GenieacsError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new GenieacsError(`GenieACS NBI request timed out after ${config.timeoutMs} ms.`, "timeout");
    }
    throw new GenieacsError(
      "Cannot reach the GenieACS NBI. Check that the server can reach the VPN/host and the URL is correct.",
      "offline",
    );
  } finally {
    clearTimeout(timer);
  }
}

export type AcsDeviceDocument = Record<string, unknown> & { _id: string };

export async function checkAcsConnection(): Promise<{ state: AcsAdapterState; message: string }> {
  const config = getGenieacsConfig();
  if (config.mode === "mock") {
    return { state: "mock", message: "Mock mode is active. Devices come from the built-in mock NBI." };
  }
  if (!config.configured) {
    return {
      state: "not_configured",
      message: "GENIEACS_NBI_URL is not set. Add it or set GENIEACS_MODE=mock.",
    };
  }
  try {
    await nbiRequest(config, `/devices/?query=${encodeURIComponent("{}")}&projection=${encodeURIComponent("_id")}`);
    return { state: "connected", message: `Connected to GenieACS NBI at ${config.baseUrlHost}.` };
  } catch (error) {
    if (error instanceof GenieacsError) return { state: error.state, message: error.message };
    return { state: "error", message: error instanceof Error ? error.message : "Unknown GenieACS error." };
  }
}

export async function listAcsDeviceDocuments(): Promise<{
  mode: AcsEffectiveMode;
  documents: AcsDeviceDocument[];
}> {
  const config = getGenieacsConfig();
  if (config.mode === "mock") {
    const documents = Array.from(getMockStore().values()).map(
      (doc) => snapshotMockDoc(doc) as AcsDeviceDocument,
    );
    return { mode: "mock", documents };
  }
  const data = await nbiRequest(config, `/devices/?query=${encodeURIComponent("{}")}`);
  const documents = Array.isArray(data) ? (data as AcsDeviceDocument[]) : [];
  return { mode: "live", documents: documents.filter((doc) => doc && typeof doc._id === "string") };
}

export async function getLiveDeviceDocument(acsDeviceId: string): Promise<AcsDeviceDocument | null> {
  const config = getGenieacsConfig();
  if (config.mode === "mock") {
    const doc = getMockStore().get(acsDeviceId);
    return doc ? (snapshotMockDoc(doc) as AcsDeviceDocument) : null;
  }
  const data = await nbiRequest(config, `/devices/${encodeURIComponent(acsDeviceId)}`);
  if (!data || typeof data !== "object") return null;
  return data as AcsDeviceDocument;
}

export type TaskSubmissionResult = {
  taskId: string | null;
  /** Mock tasks finish at once. Live tasks stay queued until the device informs again. */
  completion: "completed" | "queued";
};

export async function submitAcsTask(
  acsDeviceId: string,
  task: Record<string, unknown>,
): Promise<TaskSubmissionResult> {
  const config = getGenieacsConfig();
  if (config.mode === "mock") {
    const store = getMockStore();
    const doc = store.get(acsDeviceId);
    if (!doc) {
      throw new GenieacsError(`Mock ACS device '${acsDeviceId}' was not found.`, "unsupported", 404);
    }
    if (task.name === "setParameterValues" && Array.isArray(task.parameterValues)) {
      for (const entry of task.parameterValues as unknown[]) {
        if (Array.isArray(entry) && typeof entry[0] === "string") {
          doc[entry[0]] = entry[1];
        }
      }
    }
    return { taskId: `mock-task-${Date.now().toString(36)}`, completion: "completed" };
  }

  await nbiRequest(
    config,
    `/devices/${encodeURIComponent(acsDeviceId)}/tasks?connection_request`,
    { method: "POST", body: task },
  );
  return { taskId: null, completion: "queued" };
}
