import {
  getAcsInformUrl,
  getGenieacsConfig,
  listAcsDeviceDocuments,
  type AcsDeviceDocument,
} from "./genieacs";
import { collectOnuOverview } from "./onu-overview";
import { normalizeSerial } from "./vsol-olt";

export type OltAcsScanRow = {
  pon: string | null;
  onuId: string | null;
  serial: string | null;
  oltStatus: "online" | "offline" | "los";
  rxPowerDbm: number | null;
  acsEnrolled: boolean;
  acsDeviceId: string | null;
  acsLastInform: string | null;
  acsUrl: string | null;
  customerName: string | null;
};

export type OltAcsScanResult = {
  scannedAt: string;
  oltSource: "bridge" | "snmp" | null;
  oltIp: string | null;
  expectedAcsUrl: string | null;
  totals: {
    onus: number;
    enrolled: number;
    notEnrolled: number;
    online: number;
    offline: number;
  };
  rows: OltAcsScanRow[];
};

export class OltAcsScanError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "OltAcsScanError";
    this.status = status;
  }
}

type AcsDeviceSummary = {
  deviceId: string;
  acsUrl: string | null;
  lastInform: string | null;
  online: boolean;
};

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function getAcsDocSerial(doc: Record<string, unknown>): string | null {
  const deviceId = doc._deviceId as Record<string, unknown> | undefined;
  const fromDeviceId = readString(deviceId?._SerialNumber);
  if (fromDeviceId) return fromDeviceId;
  const id = readString(doc._id);
  if (!id) return null;
  // GenieACS device IDs look like OUI-ProductClass-SerialNumber.
  const parts = id.split("-");
  return parts.length >= 3 ? parts.slice(2).join("-") : id;
}

export function getAcsDocUrl(doc: Record<string, unknown>): string | null {
  for (const key of Object.keys(doc)) {
    if (/\.ManagementServer\.URL$/i.test(key)) {
      const value = readString(doc[key]);
      if (value) return value;
    }
  }
  return null;
}

function toSummary(doc: AcsDeviceDocument): AcsDeviceSummary | null {
  const serial = getAcsDocSerial(doc);
  if (!serial) return null;
  const lastInform = readString(doc._lastInform);
  const informedAt = lastInform ? new Date(lastInform).getTime() : Number.NaN;
  const online = Number.isFinite(informedAt) && Date.now() - informedAt <= 15 * 60 * 1000;
  return {
    deviceId: readString(doc._id) ?? serial,
    acsUrl: getAcsDocUrl(doc),
    lastInform,
    online,
  };
}

export async function scanOltAcsEnrollment(): Promise<OltAcsScanResult> {
  const config = getGenieacsConfig();
  if (config.mode !== "live") {
    throw new OltAcsScanError(
      "GenieACS is not connected in live mode. Set GENIEACS_NBI_URL (and credentials) so the scan can list the ONUs that report to your ACS.",
      400,
    );
  }

  const [overview, acsDocs] = await Promise.all([
    collectOnuOverview(),
    listAcsDeviceDocuments().catch((error) => {
      throw new OltAcsScanError(
        `Could not list devices from GenieACS: ${error instanceof Error ? error.message : String(error)}`,
        502,
      );
    }),
  ]);

  if (overview.olt.status === "not_configured") {
    throw new OltAcsScanError(
      "The OLT is not configured. Set VSOL_OLT_HOST and VSOL_OLT_SNMP_COMMUNITY, or the OLT bridge variables.",
      400,
    );
  }
  if (overview.olt.source === null) {
    throw new OltAcsScanError(
      `Could not read the ONU list from the OLT${overview.olt.error ? `: ${overview.olt.error}` : "."}`,
      502,
    );
  }

  const acsBySerial = new Map<string, AcsDeviceSummary>();
  for (const doc of acsDocs.documents) {
    const summary = toSummary(doc);
    if (!summary) continue;
    const serial = normalizeSerial(getAcsDocSerial(doc));
    if (serial && !acsBySerial.has(serial)) acsBySerial.set(serial, summary);
  }

  const rows: OltAcsScanRow[] = overview.onus
    .map((onu) => {
      const serial = onu.serial ?? null;
      const match = serial ? acsBySerial.get(normalizeSerial(serial)) ?? null : null;
      return {
        pon: onu.pon,
        onuId: onu.onuId,
        serial,
        oltStatus: onu.status,
        rxPowerDbm: onu.rxPowerDbm,
        acsEnrolled: Boolean(match),
        acsDeviceId: match?.deviceId ?? null,
        acsLastInform: match?.lastInform ?? null,
        acsUrl: match?.acsUrl ?? null,
        customerName: onu.customerName,
      };
    })
    .sort((a, b) => {
      if (a.acsEnrolled !== b.acsEnrolled) return a.acsEnrolled ? 1 : -1;
      const ponA = Number(a.pon ?? "9999");
      const ponB = Number(b.pon ?? "9999");
      if (ponA !== ponB) return ponA - ponB;
      return Number(a.onuId ?? "9999") - Number(b.onuId ?? "9999");
    });

  const enrolled = rows.filter((row) => row.acsEnrolled).length;
  const online = rows.filter((row) => row.oltStatus === "online").length;

  return {
    scannedAt: new Date().toISOString(),
    oltSource: overview.olt.source,
    oltIp: overview.olt.ip,
    expectedAcsUrl: getAcsInformUrl(),
    totals: {
      onus: rows.length,
      enrolled,
      notEnrolled: rows.length - enrolled,
      online,
      offline: rows.length - online,
    },
    rows,
  };
}
