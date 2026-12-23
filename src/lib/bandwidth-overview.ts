import { createSupabaseServerClient } from "./supabase";
import {
  getActivePPPoESessions,
  getInterfaceStats,
  getRouterIdentity,
  MikrotikError,
  type InterfaceStats,
} from "./mikrotik";
import type { RevenuePeriod } from "./noc-types";

type Row = Record<string, any>;

export type BandwidthPeriod = RevenuePeriod;

export type BandwidthPoint = {
  label: string;
  download: number;
  upload: number;
};

export type BandwidthOverview = {
  capturedAt: string;
  period: BandwidthPeriod;
  rangeStart: string;
  rangeEnd: string;
  routerOnline: boolean;
  routerName: string;
  routerError: string | null;
  sampleCount: number;
  historyReady: boolean;
  kpis: {
    totalDownloadBytes: number;
    totalUploadBytes: number;
    totalDownloadChangePct: number | null;
    totalUploadChangePct: number | null;
    peakDownloadMbps: number | null;
    peakUploadMbps: number | null;
    peakDownloadChangePct: number | null;
    peakUploadChangePct: number | null;
    avgPerUserBytes: number;
    avgPerUserChangePct: number | null;
    detail: string;
  };
  trends: {
    download: number[];
    upload: number[];
    peakDownload: number[];
    peakUpload: number[];
    avgPerUser: number[];
  };
  series: BandwidthPoint[];
  distribution: {
    downloadBytes: number;
    uploadBytes: number;
    downloadPct: number;
    uploadPct: number;
  };
  topUsers: Array<{
    username: string;
    name: string;
    plan: string | null;
    downloadBytes: number;
    uploadBytes: number;
    totalBytes: number;
    online: boolean;
  }>;
  planUsage: Array<{
    key: string;
    plan: string;
    downloadBytes: number;
    uploadBytes: number;
    sessions: number;
  }>;
  network: {
    activeSessions: number;
    usersOnline: number;
    totalSubscribers: number;
    capacityMbps: number;
    currentDownloadMbps: number | null;
    currentUploadMbps: number | null;
    utilizationPct: number | null;
  };
  trend: {
    month: BandwidthPoint[];
    last30: BandwidthPoint[];
  };
  dailyReport: Array<{
    date: string;
    label: string;
    downloadBytes: number;
    uploadBytes: number;
    totalBytes: number;
    avgSpeedMbps: number;
    utilizationPct: number | null;
  }>;
  byTime: Array<{ label: string; download: number; upload: number }>;
};

const SAMPLE_INTERVAL_MS = 30_000;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfWeek(date: Date) {
  const copy = startOfDay(date);
  const offset = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - offset);
  return copy;
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, digits = 2) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function pct(part: number, whole: number) {
  if (!Number.isFinite(whole) || whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function normalizePeriod(value: string | null): BandwidthPeriod {
  if (value === "daily" || value === "weekly" || value === "monthly" || value === "yearly") {
    return value;
  }
  return "daily";
}

function asDate(value: unknown): Date | null {
  if (!value || typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseSpeedMbps(speed: unknown): number {
  if (typeof speed !== "string") return 0;
  const match = speed.match(/(\d+(?:\.\d+)?)\s*mbps/i);
  return match ? Number(match[1]) : 0;
}

function speedLabel(speed: unknown, fallback: string): string {
  const mbps = parseSpeedMbps(speed);
  return mbps > 0 ? `${mbps} Mbps` : fallback;
}

function formatDayLabel(date: Date) {
  return date.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

async function runQuery(
  promise: PromiseLike<{ data: Row[] | null; error: any }>,
  label: string,
) {
  try {
    const { data, error } = await promise;
    if (error) {
      console.warn(`[Bandwidth Overview] ${label} query failed:`, error.message ?? error);
      return { rows: [] as Row[], ok: false };
    }
    return { rows: data ?? [], ok: true };
  } catch (error) {
    console.warn(`[Bandwidth Overview] ${label} query threw:`, error);
    return { rows: [] as Row[], ok: false };
  }
}

type TrafficSample = {
  ts: number;
  rxBytes: number;
  txBytes: number;
  rxMbps: number | null;
  txMbps: number | null;
};

type Bucket = {
  key: string;
  label: string;
  download: number;
  upload: number;
  peakRx: number;
  peakTx: number;
};

function periodBuckets(period: BandwidthPeriod, now: Date) {
  const buckets: Bucket[] = [];
  const byKey = new Map<string, Bucket>();
  let periodStart: Date;
  let previousWindowStart: Date;
  const push = (key: string, label: string) => {
    const bucket: Bucket = { key, label, download: 0, upload: 0, peakRx: 0, peakTx: 0 };
    buckets.push(bucket);
    byKey.set(key, bucket);
  };

  if (period === "daily") {
    periodStart = startOfDay(new Date(now.getTime() - 29 * 86400000));
    for (let i = 0; i < 30; i++) {
      const day = new Date(periodStart.getTime() + i * 86400000);
      push(dayKey(day), formatDayLabel(day));
    }
    previousWindowStart = new Date(periodStart.getTime() - 30 * 86400000);
  } else if (period === "weekly") {
    periodStart = new Date(startOfWeek(now).getTime() - 11 * 7 * 86400000);
    for (let i = 0; i < 12; i++) {
      const week = new Date(periodStart.getTime() + i * 7 * 86400000);
      push(dayKey(week), formatDayLabel(week));
    }
    previousWindowStart = new Date(periodStart.getTime() - 12 * 7 * 86400000);
  } else if (period === "monthly") {
    periodStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    for (let i = 0; i < 12; i++) {
      const month = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      push(
        monthKey(month),
        month.toLocaleDateString("en-PH", { month: "short", year: "2-digit" }),
      );
    }
    previousWindowStart = new Date(now.getFullYear(), now.getMonth() - 23, 1);
  } else {
    periodStart = new Date(now.getFullYear() - 4, 0, 1);
    for (let i = 0; i < 5; i++) {
      const year = now.getFullYear() - 4 + i;
      push(String(year), String(year));
    }
    previousWindowStart = new Date(now.getFullYear() - 9, 0, 1);
  }

  const bucketKeyFor = (date: Date) => {
    if (period === "daily") return dayKey(date);
    if (period === "weekly") return dayKey(startOfWeek(date));
    if (period === "monthly") return monthKey(date);
    return String(date.getFullYear());
  };

  return {
    buckets,
    byKey,
    bucketKeyFor,
    periodStart,
    previousWindowStart,
    previousWindowEnd: periodStart,
  };
}

type Delta = { date: Date; download: number; upload: number };

function buildDeltas(samples: TrafficSample[]): Delta[] {
  const deltas: Delta[] = [];
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const download = cur.rxBytes >= prev.rxBytes ? cur.rxBytes - prev.rxBytes : cur.rxBytes;
    const upload = cur.txBytes >= prev.txBytes ? cur.txBytes - prev.txBytes : cur.txBytes;
    deltas.push({
      date: new Date(cur.ts),
      download: Math.max(0, download),
      upload: Math.max(0, upload),
    });
  }
  return deltas;
}

async function ensureRouterDeviceId(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  routerName: string,
  nowIso: string,
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("network_devices")
      .upsert(
        {
          device_name: routerName,
          device_type: "mikrotik",
          management_ip: process.env.MIKROTIK_HOST ?? null,
          connection_status: "online",
          last_seen: nowIso,
          updated_at: nowIso,
        },
        { onConflict: "device_type,device_name" },
      )
      .select("id")
      .single();
    if (error || !data?.id) return null;
    return String(data.id);
  } catch {
    return null;
  }
}

export async function collectBandwidthOverview(
  rawPeriod?: string | null,
): Promise<BandwidthOverview> {
  const period = normalizePeriod(rawPeriod ?? null);
  const now = new Date();
  const nowMs = now.getTime();
  const capturedAt = now.toISOString();
  const supabase = createSupabaseServerClient();

  const [customersRes, plansRes, logsRes] = await Promise.all([
    runQuery(
      supabase
        .from("customers")
        .select("id, full_name, account_number, status, plan_id, pppoe_username, plans(plan_name, speed, monthly_fee)")
        .limit(5000),
      "customers",
    ),
    runQuery(supabase.from("plans").select("id, plan_name, speed, monthly_fee"), "plans"),
    runQuery(
      supabase
        .from("bandwidth_logs")
        .select("interface_name, rx_bytes, tx_bytes, rx_mbps, tx_mbps, recorded_at")
        .eq("interface_name", "total")
        .order("recorded_at", { ascending: true })
        .limit(50000),
      "bandwidth_logs",
    ),
  ]);

  const customers = customersRes.rows.filter((customer) => customer.status !== "deleted");
  const activeCustomers = customers.filter((customer) => customer.status === "active");

  // ── Live MikroTik collection ─────────────────────────────────────────────
  const [identityRes, sessionsRes, ifacesOneRes] = await Promise.allSettled([
    getRouterIdentity(),
    getActivePPPoESessions(),
    getInterfaceStats(),
  ]);

  const routerName =
    identityRes.status === "fulfilled" ? identityRes.value.name ?? "MikroTik Router" : "MikroTik Router";
  let routerError: string | null = null;
  if (sessionsRes.status === "rejected") {
    routerError =
      sessionsRes.reason instanceof MikrotikError || sessionsRes.reason instanceof Error
        ? sessionsRes.reason.message
        : String(sessionsRes.reason);
  } else if (ifacesOneRes.status === "rejected") {
    routerError =
      ifacesOneRes.reason instanceof MikrotikError || ifacesOneRes.reason instanceof Error
        ? ifacesOneRes.reason.message
        : String(ifacesOneRes.reason);
  }
  const routerOnline = routerError === null && identityRes.status === "fulfilled";

  const sessions = sessionsRes.status === "fulfilled" ? sessionsRes.value : [];
  const ifacesOne = ifacesOneRes.status === "fulfilled" ? ifacesOneRes.value : [];

  let ifacesTwo: InterfaceStats[] | null = null;
  if (ifacesOne.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    ifacesTwo = await getInterfaceStats().catch(() => null);
  }

  const isRunning = (iface: InterfaceStats) =>
    iface.running === "true" && iface.disabled !== "true";
  const isPppoeVirtual = (name: string) =>
    name.startsWith("<pppoe-") || name.startsWith("pppoe-") || name.startsWith("<l2tp-") || name.startsWith("<l2tp-");

  const secondByName = new Map<string, InterfaceStats>();
  for (const iface of ifacesTwo ?? []) secondByName.set(iface.name, iface);

  const rateByName = new Map<string, { rxMbps: number; txMbps: number }>();
  if (ifacesTwo) {
    for (const first of ifacesOne) {
      const second = secondByName.get(first.name);
      if (!second) continue;
      const rxDelta = Number(second["rx-byte"] ?? 0) - Number(first["rx-byte"] ?? 0);
      const txDelta = Number(second["tx-byte"] ?? 0) - Number(first["tx-byte"] ?? 0);
      rateByName.set(first.name, {
        rxMbps: Math.max(0, round((rxDelta * 8) / 1_000_000, 2)),
        txMbps: Math.max(0, round((txDelta * 8) / 1_000_000, 2)),
      });
    }
  }

  const physicalRunning = ifacesOne.filter(
    (iface) => isRunning(iface) && !isPppoeVirtual(iface.name),
  );
  const wanCandidates = physicalRunning.filter((iface) =>
    /wan|ether1|uplink|isp|fiber/i.test(iface.name),
  );
  const wanFallback = [...physicalRunning]
    .sort(
      (a, b) =>
        Number(b["rx-byte"] ?? 0) +
        Number(b["tx-byte"] ?? 0) -
        (Number(a["rx-byte"] ?? 0) + Number(a["tx-byte"] ?? 0)),
    )
    .slice(0, 2);
  const wanRunning = wanCandidates.length > 0 ? wanCandidates : wanFallback;
  const liveRxBytes = sum(wanRunning.map((iface) => Number(iface["rx-byte"] ?? 0)));
  const liveTxBytes = sum(wanRunning.map((iface) => Number(iface["tx-byte"] ?? 0)));

  let currentDownloadMbps: number | null = null;
  let currentUploadMbps: number | null = null;
  if (ifacesTwo) {
    const rxRates: number[] = [];
    const txRates: number[] = [];
    for (const iface of wanRunning) {
      const rate = rateByName.get(iface.name);
      if (!rate) continue;
      rxRates.push(rate.rxMbps);
      txRates.push(rate.txMbps);
    }
    if (rxRates.length > 0) {
      currentDownloadMbps = round(sum(rxRates));
      currentUploadMbps = round(sum(txRates));
    }
  }

  // ── Persist one real sample every 30 seconds so history builds up ────────
  const logSamples: TrafficSample[] = logsRes.rows
    .map((row) => {
      const date = asDate(row.recorded_at);
      if (!date) return null;
      return {
        ts: date.getTime(),
        rxBytes: Number(row.rx_bytes ?? 0),
        txBytes: Number(row.tx_bytes ?? 0),
        rxMbps: row.rx_mbps === null || row.rx_mbps === undefined ? null : Number(row.rx_mbps),
        txMbps: row.tx_mbps === null || row.tx_mbps === undefined ? null : Number(row.tx_mbps),
      } satisfies TrafficSample;
    })
    .filter((sample): sample is TrafficSample => sample !== null)
    .sort((a, b) => a.ts - b.ts);

  let persisted = false;
  const lastLoggedMs = logSamples.length > 0 ? logSamples[logSamples.length - 1].ts : 0;
  if (
    routerOnline &&
    ifacesTwo &&
    currentDownloadMbps !== null &&
    currentUploadMbps !== null &&
    nowMs - lastLoggedMs >= SAMPLE_INTERVAL_MS
  ) {
    const deviceId = await ensureRouterDeviceId(supabase, routerName, capturedAt);
    if (deviceId) {
      const { error } = await supabase.from("bandwidth_logs").insert({
        device_id: deviceId,
        interface_name: "total",
        rx_bytes: liveRxBytes,
        tx_bytes: liveTxBytes,
        rx_mbps: currentDownloadMbps,
        tx_mbps: currentUploadMbps,
        recorded_at: capturedAt,
      });
      persisted = !error;
      if (error) {
        console.warn("[Bandwidth Overview] sample insert failed:", error.message);
      }
    }
  }

  const liveSample: TrafficSample | null =
    routerOnline && currentDownloadMbps !== null && currentUploadMbps !== null
      ? {
          ts: nowMs,
          rxBytes: liveRxBytes,
          txBytes: liveTxBytes,
          rxMbps: currentDownloadMbps,
          txMbps: currentUploadMbps,
        }
      : null;

  const samples = [...logSamples];
  if (liveSample) samples.push(liveSample);

  const deltas = buildDeltas(samples);

  // ── Period buckets (download/upload bytes from real counter deltas) ──────
  const { buckets, byKey, bucketKeyFor, periodStart, previousWindowStart, previousWindowEnd } =
    periodBuckets(period, now);
  const periodStartMs = periodStart.getTime();
  const previousStartMs = previousWindowStart.getTime();
  const previousEndMs = previousWindowEnd.getTime();

  let prevDownload = 0;
  let prevUpload = 0;
  let prevPeakRx = 0;
  let prevPeakTx = 0;

  for (const delta of deltas) {
    const ts = delta.date.getTime();
    if (ts >= periodStartMs) {
      const bucket = byKey.get(bucketKeyFor(delta.date));
      if (bucket) {
        bucket.download += delta.download;
        bucket.upload += delta.upload;
      }
    } else if (ts >= previousStartMs && ts < previousEndMs) {
      prevDownload += delta.download;
      prevUpload += delta.upload;
    }
  }

  for (const sample of samples) {
    const ts = sample.ts;
    if (ts >= periodStartMs) {
      const bucket = byKey.get(bucketKeyFor(new Date(ts)));
      if (bucket) {
        if (sample.rxMbps !== null) bucket.peakRx = Math.max(bucket.peakRx, sample.rxMbps);
        if (sample.txMbps !== null) bucket.peakTx = Math.max(bucket.peakTx, sample.txMbps);
      }
    } else if (ts >= previousStartMs && ts < previousEndMs) {
      if (sample.rxMbps !== null) prevPeakRx = Math.max(prevPeakRx, sample.rxMbps);
      if (sample.txMbps !== null) prevPeakTx = Math.max(prevPeakTx, sample.txMbps);
    }
  }

  const series: BandwidthPoint[] = buckets.map((bucket) => ({
    label: bucket.label,
    download: bucket.download,
    upload: bucket.upload,
  }));

  const historyReady = samples.length >= 2;
  const rangeStartIso = periodStart.toISOString();
  const rangeEndIso = capturedAt;

  // ── Live PPPoE sessions: top users and per-plan usage ────────────────────
  const customerByUsername = new Map<string, Row>();
  const customerByUsernameLower = new Map<string, Row>();
  for (const customer of customers) {
    if (!customer.pppoe_username) continue;
    customerByUsername.set(String(customer.pppoe_username), customer);
    customerByUsernameLower.set(String(customer.pppoe_username).toLowerCase(), customer);
  }

  const sessionRows = sessions.map((session) => {
    const username = session.name ?? session.user ?? "unknown";
    const pppoeIface = ifacesOne.find(
      (iface) =>
        iface.name === `<pppoe-${username}>` ||
        iface.name.toLowerCase() === `<pppoe-${username.toLowerCase()}>`,
    );
    // On the router, pppoe tx-byte (to the client) is download and rx-byte (from the client) is upload.
    const uploadBytes = pppoeIface
      ? Number(pppoeIface["rx-byte"] ?? 0)
      : Number((session as any)["bytes-in"] ?? 0);
    const downloadBytes = pppoeIface
      ? Number(pppoeIface["tx-byte"] ?? 0)
      : Number((session as any)["bytes-out"] ?? 0);
    const customer =
      customerByUsername.get(username) ?? customerByUsernameLower.get(username.toLowerCase()) ?? null;
    return {
      username,
      address: session.address ?? "—",
      uptime: session.uptime ?? "—",
      downloadBytes: Math.max(0, downloadBytes),
      uploadBytes: Math.max(0, uploadBytes),
      customer,
    };
  });

  const topUsers = sessionRows
    .map((session) => ({
      username: session.username,
      name: session.customer?.full_name ?? session.username,
      plan: session.customer?.plans?.speed
        ? speedLabel(session.customer.plans.speed, session.customer.plans.plan_name ?? "Plan")
        : null,
      downloadBytes: session.downloadBytes,
      uploadBytes: session.uploadBytes,
      totalBytes: session.downloadBytes + session.uploadBytes,
      online: true,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes)
    .slice(0, 5);

  const planMap = new Map<
    string,
    { key: string; plan: string; downloadBytes: number; uploadBytes: number; sessions: number }
  >();
  for (const session of sessionRows) {
    const customer = session.customer;
    const key = customer?.plan_id ? String(customer.plan_id) : "unassigned";
    const plan = customer?.plans?.speed
      ? speedLabel(customer.plans.speed, customer.plans.plan_name ?? "Plan")
      : customer?.plans?.plan_name ?? "Unassigned";
    if (!planMap.has(key)) {
      planMap.set(key, {
        key,
        plan,
        downloadBytes: 0,
        uploadBytes: 0,
        sessions: 0,
      });
    }
    const entry = planMap.get(key)!;
    entry.downloadBytes += session.downloadBytes;
    entry.uploadBytes += session.uploadBytes;
    entry.sessions += 1;
  }
  const planUsage = Array.from(planMap.values()).sort(
    (a, b) => b.downloadBytes + b.uploadBytes - (a.downloadBytes + a.uploadBytes),
  );

  // ── Network statistics ───────────────────────────────────────────────────
  const capacityMbps = activeCustomers.reduce((total, customer) => {
    return total + parseSpeedMbps(customer.plans?.speed);
  }, 0);
  const matchedOnline = new Set<string>();
  for (const session of sessionRows) {
    if (session.customer?.id) matchedOnline.add(String(session.customer.id));
  }
  const utilizationPct =
    capacityMbps > 0 && currentDownloadMbps !== null
      ? round((currentDownloadMbps / capacityMbps) * 100, 1)
      : null;

  // ── KPI values ───────────────────────────────────────────────────────────
  const historyDownload = sum(buckets.map((bucket) => bucket.download));
  const historyUpload = sum(buckets.map((bucket) => bucket.upload));
  const liveSessionDownload = sum(sessionRows.map((session) => session.downloadBytes));
  const liveSessionUpload = sum(sessionRows.map((session) => session.uploadBytes));

  const totalDownloadBytes = historyReady ? historyDownload : liveSessionDownload;
  const totalUploadBytes = historyReady ? historyUpload : liveSessionUpload;
  const totalUsage = totalDownloadBytes + totalUploadBytes;

  const userBase = Math.max(1, activeCustomers.length);
  const avgPerUserBytes = totalUsage / userBase;

  const periodPeakRx = Math.max(0, ...buckets.map((bucket) => bucket.peakRx));
  const periodPeakTx = Math.max(0, ...buckets.map((bucket) => bucket.peakTx));
  const peakDownloadMbps = historyReady && periodPeakRx > 0 ? periodPeakRx : currentDownloadMbps;
  const peakUploadMbps = historyReady && periodPeakTx > 0 ? periodPeakTx : currentUploadMbps;

  const previousTotal = prevDownload + prevUpload;
  const detail = historyReady
    ? "vs previous period"
    : routerOnline
      ? "Current active sessions"
      : "Router offline";

  const seriesDownload = series.map((point) => point.download);
  const seriesUpload = series.map((point) => point.upload);
  const seriesPeakDownload = buckets.map((bucket) => bucket.peakRx);
  const seriesPeakUpload = buckets.map((bucket) => bucket.peakTx);
  const seriesAvgPerUser = series.map((point) => (point.download + point.upload) / userBase);

  // ── Trend: this month (weekly) and last 30 days (weekly) ────────────────
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentMonthWeekCount = Math.min(5, Math.ceil(now.getDate() / 7));

  const monthBuckets = Array.from({ length: currentMonthWeekCount }, (_, index) => ({
    key: String(index),
    label: `Week ${index + 1}`,
    download: 0,
    upload: 0,
  }));
  const last30Buckets = Array.from({ length: 4 }, (_, index) => ({
    key: String(index),
    label: `Week ${index + 1}`,
    download: 0,
    upload: 0,
  }));
  const todayStart = startOfDay(now);
  const last30Start = new Date(todayStart.getTime() - 27 * 86400000);

  const monthMap = new Map(monthBuckets.map((bucket) => [bucket.key, bucket]));
  const last30Map = new Map(last30Buckets.map((bucket) => [bucket.key, bucket]));

  for (const delta of deltas) {
    const date = delta.date;
    if (date >= firstOfMonth) {
      const weekIndex = Math.min(
        currentMonthWeekCount - 1,
        Math.floor((startOfDay(date).getTime() - firstOfMonth.getTime()) / (7 * 86400000)),
      );
      const bucket = monthMap.get(String(weekIndex));
      if (bucket) {
        bucket.download += delta.download;
        bucket.upload += delta.upload;
      }
    }
    const dayStart = startOfDay(date);
    if (dayStart >= last30Start && dayStart <= todayStart) {
      const weeksAgo = Math.floor((todayStart.getTime() - dayStart.getTime()) / (7 * 86400000));
      const index = 3 - weeksAgo;
      const bucket = last30Map.get(String(index));
      if (bucket) {
        bucket.download += delta.download;
        bucket.upload += delta.upload;
      }
    }
  }

  const trend = {
    month: monthBuckets.map(({ label, download, upload }) => ({ label, download, upload })),
    last30: last30Buckets.map(({ label, download, upload }) => ({ label, download, upload })),
  };

  // ── Detailed traffic report (last 10 days, real deltas) ──────────────────
  const dailyMap = new Map<string, { download: number; upload: number }>();
  for (const delta of deltas) {
    const key = dayKey(delta.date);
    if (!dailyMap.has(key)) dailyMap.set(key, { download: 0, upload: 0 });
    const entry = dailyMap.get(key)!;
    entry.download += delta.download;
    entry.upload += delta.upload;
  }

  const dailyReport: BandwidthOverview["dailyReport"] = [];
  for (let i = 9; i >= 0; i--) {
    const day = startOfDay(new Date(todayStart.getTime() - i * 86400000));
    const key = dayKey(day);
    const entry = dailyMap.get(key);
    const isToday = i === 0;
    if (!entry && !(isToday && !historyReady && totalUsage > 0)) continue;
    const downloadBytes = entry ? entry.download : isToday ? totalDownloadBytes : 0;
    const uploadBytes = entry ? entry.upload : isToday ? totalUploadBytes : 0;
    const totalBytes = downloadBytes + uploadBytes;
    const avgSpeedMbps = round((totalBytes * 8) / 86400 / 1_000_000, 2);
    dailyReport.push({
      date: key,
      label: day.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }),
      downloadBytes,
      uploadBytes,
      totalBytes,
      avgSpeedMbps,
      utilizationPct:
        capacityMbps > 0 ? round((avgSpeedMbps / capacityMbps) * 100, 1) : null,
    });
  }
  dailyReport.reverse();

  // ── Bandwidth by time (today in 4-hour blocks) ───────────────────────────
  const timeSlots = [
    { label: "12AM", startHour: 0 },
    { label: "4AM", startHour: 4 },
    { label: "8AM", startHour: 8 },
    { label: "12PM", startHour: 12 },
    { label: "4PM", startHour: 16 },
    { label: "8PM", startHour: 20 },
  ];
  const todayKey = dayKey(now);
  const timeMap = new Map(timeSlots.map((slot) => [slot.label, { download: 0, upload: 0 }]));
  let hasTodayDelta = false;
  for (const delta of deltas) {
    if (dayKey(delta.date) !== todayKey) continue;
    const slot = timeSlots[Math.min(5, Math.floor(delta.date.getHours() / 4))];
    const entry = timeMap.get(slot.label)!;
    entry.download += delta.download;
    entry.upload += delta.upload;
    hasTodayDelta = true;
  }
  const byTime = hasTodayDelta
    ? timeSlots.map((slot) => ({
        label: slot.label,
        download: timeMap.get(slot.label)!.download,
        upload: timeMap.get(slot.label)!.upload,
      }))
    : [];

  const distribution = {
    downloadBytes: totalDownloadBytes,
    uploadBytes: totalUploadBytes,
    downloadPct: pct(totalDownloadBytes, totalUsage),
    uploadPct: pct(totalUploadBytes, totalUsage),
  };

  return {
    capturedAt,
    period,
    rangeStart: rangeStartIso,
    rangeEnd: rangeEndIso,
    routerOnline,
    routerName,
    routerError,
    sampleCount: samples.length,
    historyReady,
    kpis: {
      totalDownloadBytes,
      totalUploadBytes,
      totalDownloadChangePct: historyReady ? pctChange(historyDownload, prevDownload) : null,
      totalUploadChangePct: historyReady ? pctChange(historyUpload, prevUpload) : null,
      peakDownloadMbps,
      peakUploadMbps,
      peakDownloadChangePct:
        historyReady && prevPeakRx > 0 && periodPeakRx > 0
          ? pctChange(periodPeakRx, prevPeakRx)
          : null,
      peakUploadChangePct:
        historyReady && prevPeakTx > 0 && periodPeakTx > 0
          ? pctChange(periodPeakTx, prevPeakTx)
          : null,
      avgPerUserBytes,
      avgPerUserChangePct: historyReady ? pctChange(totalUsage, previousTotal) : null,
      detail,
    },
    trends: {
      download: seriesDownload,
      upload: seriesUpload,
      peakDownload: seriesPeakDownload,
      peakUpload: seriesPeakUpload,
      avgPerUser: seriesAvgPerUser,
    },
    series,
    distribution,
    topUsers,
    planUsage,
    network: {
      activeSessions: sessions.length,
      usersOnline: matchedOnline.size,
      totalSubscribers: activeCustomers.length,
      capacityMbps: round(capacityMbps),
      currentDownloadMbps,
      currentUploadMbps,
      utilizationPct,
    },
    trend,
    dailyReport,
    byTime,
  };
}
