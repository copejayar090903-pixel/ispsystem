import { createSupabaseServerClient } from "./supabase";
import {
  getInterfaceStats,
  getMikrotikSnapshot,
  type ActivePPPoESession,
  type InterfaceStats,
  type RouterIdentity,
  type RouterLogEntry,
  type SystemResource,
} from "./mikrotik";
import { cache } from "./redis";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  readVsolOltBridgeSnapshot,
  readVsolOltSnapshot,
  testVsolOltConnection,
  type VsolOltSnapshot,
} from "./vsol-olt";
import type {
  AlertSeverity,
  HealthStatus,
  NocOnuRow,
  NocOverview,
  NocRange,
  RevenuePeriod,
  WorkflowStatus,
} from "./noc-types";

const LOW_SIGNAL_DBM = -27;
const LOS_SIGNAL_DBM = -35;
const OVERVIEW_FRESH_SECONDS = 30;
const OVERVIEW_STALE_SECONDS = 600;
const OLT_CACHE_SECONDS = 180;

const overviewInflight = new Map<string, Promise<NocOverview>>();

type Row = Record<string, any>;

type QueryResult = { rows: Row[]; ok: boolean; error: string | null };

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

function revenueBucketKey(date: Date, period: RevenuePeriod) {
  if (period === "daily") return dayKey(date);
  if (period === "weekly") return dayKey(startOfWeek(date));
  if (period === "monthly") return monthKey(date);
  return String(date.getFullYear());
}

function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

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
): Promise<QueryResult> {
  try {
    const { data, error } = await promise;
    if (error) {
      if (error.code !== "42P01") {
        console.warn(`[NOC] ${label} query failed:`, error.message ?? error);
      }
      return { rows: [], ok: false, error: error.message ?? String(error) };
    }
    return { rows: data ?? [], ok: true, error: null };
  } catch (error) {
    console.warn(`[NOC] ${label} query threw:`, error);
    return {
      rows: [],
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function normalizeNocRange(value: string | null): NocRange {
  if (value === "7d" || value === "30d" || value === "90d" || value === "12m") {
    return value;
  }
  return "30d";
}

export function normalizeRevenuePeriod(value: string | null): RevenuePeriod {
  if (value === "daily" || value === "weekly" || value === "monthly" || value === "yearly") {
    return value;
  }
  return "daily";
}

function rangeDays(range: NocRange): number {
  if (range === "7d") return 7;
  if (range === "90d") return 90;
  if (range === "12m") return 365;
  return 30;
}

type MikrotikLive = {
  routerOnline: boolean;
  routerError: string | null;
  identity: RouterIdentity;
  resource: SystemResource;
  sessions: ActivePPPoESession[];
  ifacesOne: InterfaceStats[];
  rateByName: Map<string, { rxMbps: number; txMbps: number }>;
  hasRateSample: boolean;
  routerLogs: RouterLogEntry[];
};

type OltLive = {
  configured: boolean;
  status: "online" | "offline" | "not_configured";
  source: "bridge" | "snmp" | null;
  snapshot: VsolOltSnapshot | null;
  error: string | null;
};

const OLT_CACHE_KEY = "noc:olt:snapshot";
let oltInflight: Promise<OltLive> | null = null;
let lastIfSample: {
  at: number;
  byName: Map<string, { rx: number; tx: number }>;
} | null = null;

async function collectMikrotikLive(): Promise<MikrotikLive> {
  let snapshot;
  try {
    snapshot = await getMikrotikSnapshot(120);
  } catch (error) {
    return {
      routerOnline: false,
      routerError: error instanceof Error ? error.message : String(error),
      identity: {},
      resource: {},
      sessions: [],
      ifacesOne: [],
      rateByName: new Map(),
      hasRateSample: false,
      routerLogs: [],
    };
  }

  const routerOnline =
    !snapshot.errors.identity && !snapshot.errors.resource && !snapshot.errors.sessions;
  const routerError =
    snapshot.errors.identity ?? snapshot.errors.resource ?? snapshot.errors.sessions ?? null;
  const ifacesOne = snapshot.interfaces;
  const startedAt = Date.now();
  const current = new Map<string, { rx: number; tx: number }>();
  for (const iface of ifacesOne) {
    current.set(iface.name, {
      rx: Number(iface["rx-byte"] ?? 0),
      tx: Number(iface["tx-byte"] ?? 0),
    });
  }

  const rateByName = new Map<string, { rxMbps: number; txMbps: number }>();
  const previous = lastIfSample;
  const elapsedMs = previous ? startedAt - previous.at : 0;
  if (ifacesOne.length > 0 && previous && elapsedMs >= 1000 && elapsedMs <= 120000) {
    const seconds = elapsedMs / 1000;
    for (const [name, cur] of current) {
      const prev = previous.byName.get(name);
      if (!prev) continue;
      rateByName.set(name, {
        rxMbps: Math.max(0, round(((cur.rx - prev.rx) * 8) / 1_000_000 / seconds, 2)),
        txMbps: Math.max(0, round(((cur.tx - prev.tx) * 8) / 1_000_000 / seconds, 2)),
      });
    }
  } else if (ifacesOne.length > 0) {
    // First sample in this process: take one short second reading.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const second = await getInterfaceStats().catch(() => null);
    if (second) {
      const seconds = Math.max(1, (Date.now() - startedAt) / 1000);
      const secondByName = new Map<string, InterfaceStats>();
      for (const iface of second) secondByName.set(iface.name, iface);
      for (const first of ifacesOne) {
        const next = secondByName.get(first.name);
        if (!next) continue;
        const rxDelta = Number(next["rx-byte"] ?? 0) - Number(first["rx-byte"] ?? 0);
        const txDelta = Number(next["tx-byte"] ?? 0) - Number(first["tx-byte"] ?? 0);
        rateByName.set(first.name, {
          rxMbps: Math.max(0, round((rxDelta * 8) / 1_000_000 / seconds, 2)),
          txMbps: Math.max(0, round((txDelta * 8) / 1_000_000 / seconds, 2)),
        });
      }
    }
  }
  if (ifacesOne.length > 0) {
    lastIfSample = { at: startedAt, byName: current };
  }

  return {
    routerOnline,
    routerError,
    identity: snapshot.identity,
    resource: snapshot.resource,
    sessions: snapshot.sessions,
    ifacesOne,
    rateByName,
    hasRateSample: rateByName.size > 0,
    routerLogs: snapshot.logs,
  };
}

async function fetchOltLive(configured: boolean, bridge: ReturnType<typeof getSafeBridgeConfig>): Promise<OltLive> {
  try {
    let source: "bridge" | "snmp";
    let snapshot: VsolOltSnapshot;
    if (bridge) {
      snapshot = await readVsolOltBridgeSnapshot();
      source = "bridge";
    } else {
      const config = getVsolOltConfig();
      await testVsolOltConnection(config);
      snapshot = await readVsolOltSnapshot(config);
      source = "snmp";
    }
    await cache.set(OLT_CACHE_KEY, { source, snapshot }, OLT_CACHE_SECONDS);
    return { configured, status: "online", source, snapshot, error: null };
  } catch (error) {
    return {
      configured,
      status: "offline",
      source: null,
      snapshot: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function collectOltLive(): Promise<OltLive> {
  const bridge = getSafeBridgeConfig();
  const configured =
    Boolean(bridge) ||
    Boolean(process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY);
  if (!configured) {
    return { configured, status: "not_configured", source: null, snapshot: null, error: null };
  }

  const cached = await cache.get<{ source: "bridge" | "snmp"; snapshot: VsolOltSnapshot }>(
    OLT_CACHE_KEY,
  );
  if (cached?.snapshot) {
    return { configured, status: "online", source: cached.source, snapshot: cached.snapshot, error: null };
  }

  if (oltInflight) return oltInflight;
  oltInflight = fetchOltLive(configured, bridge).finally(() => {
    oltInflight = null;
  });
  return oltInflight;
}

export async function collectNocOverview(
  rawRange: string | null,
  rawPeriod?: string | null,
): Promise<NocOverview> {
  const range = normalizeNocRange(rawRange);
  const period = normalizeRevenuePeriod(rawPeriod ?? null);
  const cacheKey = `noc:overview:${range}:${period}`;

  const cached = await cache.get<{ at: number; overview: NocOverview }>(cacheKey);
  if (cached && Date.now() - cached.at < OVERVIEW_FRESH_SECONDS * 1000) {
    return cached.overview;
  }

  let running = overviewInflight.get(cacheKey);
  if (!running) {
    running = buildNocOverview(range, period)
      .then(async (overview) => {
        await cache.set(cacheKey, { at: Date.now(), overview }, OVERVIEW_STALE_SECONDS);
        return overview;
      })
      .finally(() => {
        overviewInflight.delete(cacheKey);
      });
    overviewInflight.set(cacheKey, running);
  }

  if (cached?.overview) {
    // Return the last result now and refresh it in the background.
    running.catch(() => undefined);
    return cached.overview;
  }
  return running;
}

async function buildNocOverview(
  range: NocRange,
  period: RevenuePeriod,
): Promise<NocOverview> {
  const now = new Date();
  const capturedAt = now.toISOString();
  const supabase = createSupabaseServerClient();

  const mikrotikPromise = collectMikrotikLive();
  const oltPromise = collectOltLive();

  const [customersRes, plansRes, billsRes, paymentsRes, logsRes, devicesRes, onusRes, alertsRes, monitorLogsRes, bandwidthRes, routerLogsDbRes] =
    await Promise.all([
      runQuery(
        supabase
          .from("customers")
          .select("id, full_name, account_number, status, due_date, created_at, plan_id, pppoe_username, plans(plan_name, monthly_fee, speed)")
          .limit(5000),
        "customers",
      ),
      runQuery(supabase.from("plans").select("id, plan_name, monthly_fee, speed"), "plans"),
      runQuery(
        supabase
          .from("bills")
          .select("id, customer_id, status, amount_due, due_date, billing_year, billing_month, paid_at, created_at")
          .limit(5000),
        "bills",
      ),
      runQuery(
        supabase
          .from("payments")
          .select("id, customer_id, billing_id, amount_paid, method, status, submitted_at, reviewed_at")
          .order("submitted_at", { ascending: false })
          .limit(5000),
        "payments",
      ),
      runQuery(
        supabase
          .from("activity_logs")
          .select("id, event_type, description, pppoe_username, customer_name, created_at")
          .order("created_at", { ascending: false })
          .limit(40),
        "activity_logs",
      ),
      runQuery(supabase.from("network_devices").select("*"), "network_devices"),
      runQuery(
        supabase
          .from("olt_onus")
          .select("id, olt_device_id, serial_number, pon_index, onu_index, status, rx_power, tx_power, last_seen, updated_at")
          .limit(2000),
        "olt_onus",
      ),
      runQuery(
        supabase
          .from("network_alerts")
          .select("id, device_id, alert_type, severity, description, status, created_at, resolved_at, network_devices(device_name, device_type)")
          .order("created_at", { ascending: false })
          .limit(100),
        "network_alerts",
      ),
      runQuery(
        supabase
          .from("monitoring_logs")
          .select("id, worker_name, event_type, message, status, created_at")
          .order("created_at", { ascending: false })
          .limit(30),
        "monitoring_logs",
      ),
      runQuery(
        supabase
          .from("bandwidth_logs")
          .select("interface_name, rx_bytes, tx_bytes, rx_mbps, tx_mbps, recorded_at")
          .order("recorded_at", { ascending: false })
          .limit(1000),
        "bandwidth_logs",
      ),
      runQuery(
        supabase
          .from("router_monitoring_logs")
          .select("active_pppoe, recorded_at")
          .order("recorded_at", { ascending: false })
          .limit(100),
        "router_monitoring_logs",
      ),
    ]);

  const customers = customersRes.rows.filter(
    (customer) => customer.status !== "deleted" && !customer.deleted_at,
  );
  const plans = plansRes.rows;
  const bills = billsRes.rows;
  const payments = paymentsRes.rows;

  const planById = new Map<string, Row>();
  for (const plan of plans) planById.set(plan.id, plan);

  // ── Subscribers ──────────────────────────────────────────────────────────
  const days = rangeDays(range);
  const rangeStart = startOfDay(new Date(now.getTime() - (days - 1) * 86400000));
  if (range === "12m") {
    rangeStart.setTime(new Date(now.getFullYear(), now.getMonth() - 11, 1).getTime());
  }
  const rangeSpanMs = now.getTime() - rangeStart.getTime();
  const previousStart = new Date(rangeStart.getTime() - rangeSpanMs);

  const newRegistrations = customers.filter(
    (c) => c.created_at && new Date(c.created_at) >= rangeStart,
  ).length;
  const previousRegistrations = customers.filter((c) => {
    if (!c.created_at) return false;
    const created = new Date(c.created_at);
    return created >= previousStart && created < rangeStart;
  }).length;

  // Last 14 days of new registrations (real customer creation dates).
  const subscriberTrend: number[] = [];
  for (let i = 13; i >= 0; i--) {
    const dayStart = startOfDay(new Date(now.getTime() - i * 86400000));
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    subscriberTrend.push(
      customers.filter((c) => {
        if (!c.created_at) return false;
        const created = new Date(c.created_at);
        return created >= dayStart && created < dayEnd;
      }).length,
    );
  }

  const pppoeTrend = routerLogsDbRes.rows
    .filter((row) => row.active_pppoe !== null && row.active_pppoe !== undefined)
    .reverse()
    .slice(-14)
    .map((row) => Number(row.active_pppoe ?? 0));

  const activeCustomers = customers.filter((c) => c.status === "active");
  const disconnectedCustomers = customers.filter(
    (c) => c.status === "disconnected" || c.status === "inactive",
  );
  const suspendedCustomers = customers.filter((c) => c.status === "suspended");
  const expiredCustomers = customers.filter((c) => {
    if (!c.due_date) return false;
    if (!["overdue", "expired", "unpaid", "suspended"].includes(String(c.status))) {
      return false;
    }
    return new Date(c.due_date).getTime() < now.getTime();
  });

  // ── Financials ───────────────────────────────────────────────────────────
  const verifiedPayments = payments.filter((p) => p.status === "verified");
  const pendingPaymentsList = payments.filter((p) => p.status === "pending");
  const failedPayments = payments.filter(
    (p) => p.status === "rejected" || p.status === "failed",
  );

  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const verifiedThisMonth = verifiedPayments.filter(
    (p) => p.submitted_at && new Date(p.submitted_at) >= currentMonthStart,
  );
  const verifiedLastMonth = verifiedPayments.filter((p) => {
    if (!p.submitted_at) return false;
    const date = new Date(p.submitted_at);
    return date >= lastMonthStart && date < currentMonthStart;
  });

  const revenueThisMonth = sum(verifiedThisMonth.map((p) => Number(p.amount_paid ?? 0)));
  const revenueLastMonth = sum(verifiedLastMonth.map((p) => Number(p.amount_paid ?? 0)));
  const collectedPayments = sum(verifiedPayments.map((p) => Number(p.amount_paid ?? 0)));

  const outstandingBills = bills.filter((b) => b.status !== "paid");
  const outstandingBalance = sum(outstandingBills.map((b) => Number(b.amount_due ?? 0)));
  const overdueInvoices = bills.filter(
    (b) =>
      b.status === "overdue" ||
      (b.status !== "paid" && b.due_date && new Date(b.due_date).getTime() < now.getTime()),
  ).length;
  const pendingPaymentsAmount = sum(
    pendingPaymentsList.map((p) => Number(p.amount_paid ?? 0)),
  );

  // ── Revenue series grouped by the selected period tab ───────────────────
  const series: Array<{ label: string; revenue: number; pending: number }> = [];
  const seriesByKey = new Map<string, { label: string; revenue: number; pending: number }>();
  let periodStart: Date;
  let previousWindowStart: Date;

  if (period === "daily") {
    periodStart = startOfDay(new Date(now.getTime() - 29 * 86400000));
    for (let i = 0; i < 30; i++) {
      const day = new Date(periodStart.getTime() + i * 86400000);
      const entry = {
        label: day.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(dayKey(day), entry);
    }
    previousWindowStart = new Date(periodStart.getTime() - 30 * 86400000);
  } else if (period === "weekly") {
    const currentWeekStart = startOfWeek(now);
    periodStart = new Date(currentWeekStart.getTime() - 11 * 7 * 86400000);
    for (let i = 0; i < 12; i++) {
      const week = new Date(periodStart.getTime() + i * 7 * 86400000);
      const entry = {
        label: week.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(dayKey(week), entry);
    }
    previousWindowStart = new Date(periodStart.getTime() - 12 * 7 * 86400000);
  } else if (period === "monthly") {
    periodStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    for (let i = 0; i < 12; i++) {
      const month = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const entry = {
        label: month.toLocaleDateString("en-PH", { month: "short", year: "2-digit" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(monthKey(month), entry);
    }
    previousWindowStart = new Date(now.getFullYear(), now.getMonth() - 23, 1);
  } else {
    const currentYear = now.getFullYear();
    periodStart = new Date(currentYear - 4, 0, 1);
    for (let i = 0; i < 5; i++) {
      const year = currentYear - 4 + i;
      const entry = { label: String(year), revenue: 0, pending: 0 };
      series.push(entry);
      seriesByKey.set(String(year), entry);
    }
    previousWindowStart = new Date(currentYear - 9, 0, 1);
  }
  const previousWindowEnd = periodStart;

  for (const payment of verifiedPayments) {
    if (!payment.submitted_at) continue;
    const date = new Date(payment.submitted_at);
    if (date < periodStart) continue;
    const bucket = seriesByKey.get(revenueBucketKey(date, period));
    if (bucket) bucket.revenue += Number(payment.amount_paid ?? 0);
  }
  for (const payment of pendingPaymentsList) {
    if (!payment.submitted_at) continue;
    const date = new Date(payment.submitted_at);
    if (date < periodStart) continue;
    const bucket = seriesByKey.get(revenueBucketKey(date, period));
    if (bucket) bucket.pending += Number(payment.amount_paid ?? 0);
  }

  const revenueTotal = sum(series.map((entry) => entry.revenue));
  const previousTotal = sum(
    verifiedPayments
      .filter((p) => {
        if (!p.submitted_at) return false;
        const date = new Date(p.submitted_at);
        return date >= previousWindowStart && date < previousWindowEnd;
      })
      .map((p) => Number(p.amount_paid ?? 0)),
  );

  const todayStart = startOfDay(now);
  const weekStart = new Date(todayStart.getTime() - 6 * 86400000);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const dailyRevenue = sum(
    verifiedPayments
      .filter((p) => p.submitted_at && new Date(p.submitted_at) >= todayStart)
      .map((p) => Number(p.amount_paid ?? 0)),
  );
  const weeklyRevenue = sum(
    verifiedPayments
      .filter((p) => p.submitted_at && new Date(p.submitted_at) >= weekStart)
      .map((p) => Number(p.amount_paid ?? 0)),
  );
  const annualRevenue = sum(
    verifiedPayments
      .filter((p) => p.submitted_at && new Date(p.submitted_at) >= yearStart)
      .map((p) => Number(p.amount_paid ?? 0)),
  );

  // ── MikroTik live collection ─────────────────────────────────────────────
  const mt = await mikrotikPromise;
  const identity = mt.identity;
  const resource = mt.resource;
  const sessions = mt.sessions;
  const ifacesOne = mt.ifacesOne;
  const routerLogs = mt.routerLogs;
  const routerOnline = mt.routerOnline;
  const routerError = mt.routerError;
  const rateByName = mt.rateByName;
  const hasRateSample = mt.hasRateSample;

  const li = process.env.MIKROTIK_HOST
    ? process.env.MIKROTIK_HOST.includes(":")
      ? process.env.MIKROTIK_HOST
      : `${process.env.MIKROTIK_HOST}:${process.env.MIKROTIK_PORT ?? 10251}`
    : null;

  const isRunning = (iface: InterfaceStats) =>
    iface.running === "true" && iface.disabled !== "true";
  const isPppoeVirtual = (name: string) =>
    name.startsWith("<pppoe-") || name.startsWith("pppoe-") || name.startsWith("<l2tp-");

  const runningIfaces = ifacesOne.filter(isRunning);
  const wanCandidates = runningIfaces.filter(
    (iface) => !isPppoeVirtual(iface.name) && /wan|ether1|uplink|isp|fiber/i.test(iface.name),
  );
  const fallbackWan = runningIfaces
    .filter((iface) => !isPppoeVirtual(iface.name) && iface.type !== "ppp")
    .sort(
      (a, b) =>
        Number(b["rx-byte"] ?? 0) + Number(b["tx-byte"] ?? 0) -
        (Number(a["rx-byte"] ?? 0) + Number(a["tx-byte"] ?? 0)),
    )
    .slice(0, 2);
  const wanIfaces = wanCandidates.length > 0 ? wanCandidates : fallbackWan;

  const wanInterfaces = wanIfaces.map((iface) => {
    const rate = rateByName.get(iface.name);
    return {
      name: iface.name,
      running: isRunning(iface),
      rxMbps: rate?.rxMbps ?? null,
      txMbps: rate?.txMbps ?? null,
    };
  });

  const wanStatus: "up" | "down" | "unknown" = !routerOnline
    ? "unknown"
    : wanInterfaces.length === 0
      ? "unknown"
      : wanInterfaces.some((iface) => iface.running)
        ? "up"
        : "down";

  let totalRxMbps: number | null = null;
  let totalTxMbps: number | null = null;
  if (hasRateSample) {
    const rxRates: number[] = [];
    const txRates: number[] = [];
    for (const iface of ifacesOne) {
      if (!isRunning(iface) || isPppoeVirtual(iface.name)) continue;
      const rate = rateByName.get(iface.name);
      if (!rate) continue;
      rxRates.push(rate.rxMbps);
      txRates.push(rate.txMbps);
    }
    totalRxMbps = round(sum(rxRates));
    totalTxMbps = round(sum(txRates));
  }

  const cpuLoad = routerOnline ? Number(resource["cpu-load"] ?? 0) : null;
  const freeMemory = Number(resource["free-memory"] ?? 0);
  const totalMemory = Number(resource["total-memory"] ?? 0);
  const usedMemory = Math.max(0, totalMemory - freeMemory);
  const memoryUsedPct =
    routerOnline && totalMemory > 0 ? Math.round((usedMemory / totalMemory) * 100) : null;

  const routerName = identity.name ?? "MikroTik Router";
  const routerVersion = resource.version ?? "Unknown";
  const routerUptime = resource.uptime ?? "Unknown";

  const sessionRows = sessions.map((session) => {
    const username = session.name ?? session.user ?? "unknown";
    const pppoeIface = ifacesOne.find(
      (iface) =>
        iface.name === `<pppoe-${username}>` ||
        iface.name.toLowerCase() === `<pppoe-${username.toLowerCase()}>`,
    );
    return {
      username,
      address: session.address ?? "—",
      uptime: session.uptime ?? "—",
      callerId: session["caller-id"] ?? null,
      router: routerName,
      bytesIn: pppoeIface ? Number(pppoeIface["rx-byte"] ?? 0) : Number(session["bytes-in"] ?? 0),
      bytesOut: pppoeIface ? Number(pppoeIface["tx-byte"] ?? 0) : Number(session["bytes-out"] ?? 0),
    };
  });

  const failedAuthLogs = routerLogs.filter((entry: RouterLogEntry) => {
    const topics = (entry.topics ?? "").toLowerCase();
    const message = (entry.message ?? "").toLowerCase();
    const isPpp = topics.includes("ppp") || message.includes("pppoe") || message.includes("ppp");
    return (
      isPpp &&
      /(login failed|authentication failed|authentication failure|failed to authenticate|invalid user|no such user)/.test(
        message,
      )
    );
  });

  const activeSessions = routerOnline ? sessions.length : 0;
  const failedAttempts = failedAuthLogs.length;
  const pppoeDisconnected = disconnectedCustomers.length + suspendedCustomers.length;
  const pppoeSuccessRate =
    activeSessions + failedAttempts > 0
      ? Math.round((activeSessions / (activeSessions + failedAttempts)) * 1000) / 10
      : null;

  // ── OLT live collection ──────────────────────────────────────────────────
  const oltLive = await oltPromise;
  const oltConfigured = oltLive.configured;
  const oltStatus = oltLive.status;
  const oltSource = oltLive.source;
  const oltSnapshot = oltLive.snapshot;
  const oltError = oltLive.error;

  const onuRows: NocOnuRow[] = (oltSnapshot?.onus ?? []).map((onu) => {
    const rx = onu.rxPowerDbm;
    const signal: NocOnuRow["signal"] =
      rx === null
        ? "unknown"
        : rx <= LOS_SIGNAL_DBM
          ? "los"
          : rx < LOW_SIGNAL_DBM
            ? "low"
            : "ok";
    return {
      pon: onu.pon,
      onuId: onu.onuId,
      serial: onu.serial,
      rxPowerDbm: onu.rxPowerDbm,
      txPowerDbm: onu.txPowerDbm,
      signal,
    };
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
    if (onu.rxPowerDbm !== null) {
      port.online += 1;
      port.rx.push(onu.rxPowerDbm);
    } else {
      port.offline += 1;
    }
    if (onu.signal === "los") port.los += 1;
  }
  const ponPorts = Array.from(ponMap.values())
    .map((port) => ({
      pon: port.pon,
      total: port.total,
      online: port.online,
      offline: port.offline,
      los: port.los,
      avgRxDbm: port.rx.length ? round(sum(port.rx) / port.rx.length, 2) : null,
    }))
    .sort((a, b) => a.pon.localeCompare(b.pon));

  const oltOnlineOnus = oltSnapshot ? onuRows.filter((o) => o.rxPowerDbm !== null).length : null;
  const oltOfflineOnus = oltSnapshot ? onuRows.length - oltOnlineOnus! : null;
  const oltLosOnus = oltSnapshot ? onuRows.filter((o) => o.signal === "los").length : null;
  const oltLowSignalOnus = oltSnapshot
    ? onuRows.filter((o) => o.signal === "low").length
    : null;

  const oltDevice = devicesRes.rows.find((device) => device.device_type === "olt");
  const oltOnusDb = onusRes.rows;
  const dbLastSeen = oltOnusDb
    .map((onu) => onu.last_seen ?? onu.updated_at)
    .filter(Boolean)
    .sort()
    .pop() as string | undefined;
  const lastSync = oltSnapshot?.capturedAt ?? oltDevice?.last_seen ?? dbLastSeen ?? null;

  const dbRx = oltOnusDb
    .map((onu) => Number(onu.rx_power))
    .filter((value) => Number.isFinite(value));
  const lastReading =
    oltOnusDb.length > 0
      ? {
          capturedAt: (oltDevice?.last_seen ?? dbLastSeen ?? null) as string | null,
          totalOnus: oltOnusDb.length,
          averageRxDbm: dbRx.length ? round(sum(dbRx) / dbRx.length, 2) : null,
        }
      : null;

  const oltName = oltDevice?.device_name ?? "VSOL OLT";
  const oltIp = oltDevice?.management_ip ?? process.env.VSOL_OLT_HOST ?? null;

  // ── Bandwidth / usage analytics ──────────────────────────────────────────
  const totalDownloadBytes = sum(ifacesOne.filter(isRunning).map((i) => Number(i["rx-byte"] ?? 0)));
  const totalUploadBytes = sum(ifacesOne.filter(isRunning).map((i) => Number(i["tx-byte"] ?? 0)));

  const bandwidthRows = bandwidthRes.rows
    .filter((row) => row.recorded_at && new Date(row.recorded_at) >= rangeStart)
    .reverse()
    .filter((row) => row.rx_mbps !== null || row.tx_mbps !== null);

  let usageSeries: NocOverview["usage"]["series"] = [];
  let usageHistorical = false;
  if (bandwidthRows.length > 0) {
    usageHistorical = true;
    usageSeries = bandwidthRows.map((row) => ({
      label: new Date(row.recorded_at).toLocaleTimeString("en-PH", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      timestamp: row.recorded_at,
      rxMbps: row.rx_mbps === null ? null : round(Number(row.rx_mbps)),
      txMbps: row.tx_mbps === null ? null : round(Number(row.tx_mbps)),
    }));
  } else if (routerOnline && totalRxMbps !== null && totalTxMbps !== null) {
    usageSeries = [
      {
        label: now.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" }),
        timestamp: capturedAt,
        rxMbps: totalRxMbps,
        txMbps: totalTxMbps,
      },
    ];
  }

  const rxSeriesValues = usageSeries
    .map((point) => point.rxMbps)
    .filter((value): value is number => value !== null);
  const txSeriesValues = usageSeries
    .map((point) => point.txMbps)
    .filter((value): value is number => value !== null);

  const customerNameByUsername = new Map<string, string>();
  for (const customer of customers) {
    if (customer.pppoe_username) {
      customerNameByUsername.set(customer.pppoe_username, customer.full_name);
    }
  }

  const topSubscribers = sessionRows
    .map((session) => ({
      username: session.username,
      name: customerNameByUsername.get(session.username) ?? null,
      bytesIn: session.bytesIn,
      bytesOut: session.bytesOut,
      totalBytes: session.bytesIn + session.bytesOut,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes)
    .slice(0, 5);

  // ── Plans & payment tracking ─────────────────────────────────────────────
  const customerPlanMap = new Map<string, string | null>();
  for (const customer of customers) customerPlanMap.set(customer.id, customer.plan_id ?? null);

  const planStats = plans.map((plan) => {
    const planCustomers = customers.filter((c) => c.plan_id === plan.id);
    const customerIds = new Set(planCustomers.map((c) => c.id));
    const planRevenue = sum(
      verifiedPayments
        .filter((p) => p.customer_id && customerIds.has(p.customer_id))
        .map((p) => Number(p.amount_paid ?? 0)),
    );
    return {
      planName: plan.plan_name ?? "Unnamed plan",
      subscribers: planCustomers.length,
      revenue: planRevenue,
      monthlyFee: Number(plan.monthly_fee ?? 0),
    };
  });
  const sortedPlans = [...planStats].sort((a, b) => b.subscribers - a.subscribers);
  const mostPopularPlan =
    sortedPlans.length > 0 && sortedPlans[0].subscribers > 0
      ? { planName: sortedPlans[0].planName, subscribers: sortedPlans[0].subscribers }
      : null;

  const invoicedThisMonth = sum(
    bills
      .filter(
        (b) =>
          b.billing_year === now.getFullYear() && b.billing_month === now.getMonth() + 1,
      )
      .map((b) => Number(b.amount_due ?? 0)),
  );
  const monthDenominator = invoicedThisMonth > 0 ? invoicedThisMonth : revenueThisMonth + outstandingBalance;
  const collectionRate =
    monthDenominator > 0 ? Math.round((revenueThisMonth / monthDenominator) * 1000) / 10 : null;

  const paidSubscriptionsCount = activeCustomers.length;

  // ── Activity feed ────────────────────────────────────────────────────────
  const activity: NocOverview["activity"] = [];

  for (const log of logsRes.rows) {
    const type = String(log.event_type ?? "");
    const description = String(log.description ?? "");
    const target = log.pppoe_username ?? log.customer_name ?? null;
    let kind: NocOverview["activity"][number]["kind"] = "system";
    let label = "System event";
    if (type === "auto_expired") {
      kind = "expired";
      label = "Account expired";
    } else if (type === "disconnect" || type === "disable") {
      kind = "disconnected";
      label = "Subscriber disconnected";
    } else if (type === "enable") {
      kind = "connected";
      label = "Subscriber connected";
    } else if (type === "payment") {
      kind = "payment";
      label = "Payment recorded";
    } else if (type === "status_change") {
      const lower = description.toLowerCase();
      if (lower.includes("active") || lower.includes("restored") || lower.includes("reconnect")) {
        kind = "reactivated";
        label = "Account reactivated";
      } else if (lower.includes("suspend") || lower.includes("disconnect") || lower.includes("expire")) {
        kind = "disconnected";
        label = "Subscriber disconnected";
      } else {
        kind = "system";
        label = "Status changed";
      }
    } else if (type === "customer_created") {
      kind = "system";
      label = "Subscriber registered";
    }
    activity.push({
      id: `log-${log.id}`,
      kind,
      label,
      target,
      timestamp: log.created_at ?? capturedAt,
      description,
    });
  }

  failedAuthLogs.slice(0, 8).forEach((entry, index) => {
    const message = entry.message ?? "PPPoE authentication failed";
    const userMatch = message.match(/user\s+['"]?([^'"\s]+)['"]?/i);
    activity.push({
      id: `auth-${index}-${entry.time ?? ""}`,
      kind: "auth_failure",
      label: "Authentication failure",
      target: userMatch?.[1] ?? null,
      timestamp: capturedAt,
      description: message,
    });
  });

  activity.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  const activityFeed = activity.slice(0, 16);

  // ── Billing workflow ─────────────────────────────────────────────────────
  const monthName = now.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
  const billsThisMonth = bills.filter(
    (b) => b.billing_year === now.getFullYear() && b.billing_month === now.getMonth() + 1,
  );
  const activeWithDue = activeCustomers.filter((c) => Boolean(c.due_date)).length;
  const monthActivity = logsRes.rows.filter(
    (log) => log.created_at && new Date(log.created_at) >= currentMonthStart,
  );
  const reactivationLogs = monthActivity.filter(
    (log) => log.event_type === "enable" || log.event_type === "payment",
  ).length;

  const workflow: NocOverview["billingWorkflow"] = [
    {
      key: "invoice_generation",
      label: "Invoice Generation",
      status: billsThisMonth.length > 0 ? "completed" : "pending",
      detail:
        billsThisMonth.length > 0
          ? `${billsThisMonth.length} invoice${billsThisMonth.length === 1 ? "" : "s"} for ${monthName}`
          : `No invoices generated for ${monthName}`,
      updatedAt: billsThisMonth[0]?.created_at ?? null,
    },
    {
      key: "payment_verification",
      label: "Payment Verification",
      status: pendingPaymentsList.length > 0 ? "pending" : "completed",
      detail:
        pendingPaymentsList.length > 0
          ? `${pendingPaymentsList.length} payment${pendingPaymentsList.length === 1 ? "" : "s"} awaiting review`
          : "No payments awaiting verification",
      updatedAt: pendingPaymentsList[0]?.submitted_at ?? null,
    },
    {
      key: "payment_confirmation",
      label: "Payment Confirmation",
      status: verifiedThisMonth.length > 0 ? "completed" : "pending",
      detail:
        verifiedThisMonth.length > 0
          ? `${verifiedThisMonth.length} payment${verifiedThisMonth.length === 1 ? "" : "s"} confirmed this month`
          : "No confirmed payments this month",
      updatedAt: verifiedThisMonth[0]?.reviewed_at ?? verifiedThisMonth[0]?.submitted_at ?? null,
    },
    {
      key: "due_date_calculation",
      label: "Due Date Calculation",
      status: activeWithDue > 0 ? "completed" : "pending",
      detail:
        activeWithDue > 0
          ? `${activeWithDue} active account${activeWithDue === 1 ? "" : "s"} have a due date`
          : "No active accounts have a due date",
      updatedAt: null,
    },
    {
      key: "account_expiration",
      label: "Account Expiration",
      status: expiredCustomers.length > 0 ? "processing" : "completed",
      detail:
        expiredCustomers.length > 0
          ? `${expiredCustomers.length} account${expiredCustomers.length === 1 ? "" : "s"} past due`
          : "No accounts past due",
      updatedAt: expiredCustomers[0]?.due_date ?? null,
    },
    {
      key: "pppoe_suspension",
      label: "PPPoE Suspension",
      status:
        suspendedCustomers.length > 0
          ? routerOnline
            ? "completed"
            : "failed"
          : "completed",
      detail:
        suspendedCustomers.length > 0
          ? routerOnline
            ? `${suspendedCustomers.length} account${suspendedCustomers.length === 1 ? "" : "s"} suspended`
            : "Router unreachable; suspension sync pending"
          : "No accounts currently suspended",
      updatedAt: null,
    },
    {
      key: "account_reconnection",
      label: "Account Reconnection",
      status: reactivationLogs > 0 ? "completed" : "pending",
      detail:
        reactivationLogs > 0
          ? `${reactivationLogs} reconnect or payment event${reactivationLogs === 1 ? "" : "s"} this month`
          : "No reconnection events this month",
      updatedAt: monthActivity[0]?.created_at ?? null,
    },
  ];

  // ── Alerts ───────────────────────────────────────────────────────────────
  const alertRows: NocOverview["alerts"] = [];

  for (const alert of alertsRes.rows) {
    const device = Array.isArray(alert.network_devices)
      ? alert.network_devices[0]
      : alert.network_devices;
    const severity: AlertSeverity =
      alert.status === "resolved" ? "resolved" : (alert.severity as AlertSeverity);
    alertRows.push({
      id: String(alert.id),
      severity,
      timestamp: alert.created_at ?? capturedAt,
      target: device?.device_name ?? "System",
      description: alert.description ?? alert.alert_type ?? "Network alert",
      status: alert.status ?? "open",
      source: "database",
      type: alert.alert_type ?? "network",
    });
  }

  const liveAlerts: NocOverview["alerts"] = [];
  if (!routerOnline) {
    liveAlerts.push({
      id: "live-router-offline",
      severity: "critical",
      timestamp: capturedAt,
      target: routerName,
      description: routerError
        ? `MikroTik router is offline: ${routerError}`
        : "MikroTik router is offline.",
      status: "live",
      source: "live",
      type: "mikrotik_offline",
    });
  } else {
    if (cpuLoad !== null && cpuLoad >= 80) {
      liveAlerts.push({
        id: "live-router-cpu",
        severity: cpuLoad >= 95 ? "critical" : "warning",
        timestamp: capturedAt,
        target: routerName,
        description: `Router CPU utilization is ${cpuLoad}%.`,
        status: "live",
        source: "live",
        type: "high_cpu",
      });
    }
    if (memoryUsedPct !== null && memoryUsedPct >= 85) {
      liveAlerts.push({
        id: "live-router-memory",
        severity: memoryUsedPct >= 95 ? "critical" : "warning",
        timestamp: capturedAt,
        target: routerName,
        description: `Router memory utilization is ${memoryUsedPct}%.`,
        status: "live",
        source: "live",
        type: "high_memory",
      });
    }
  }
  if (oltStatus === "offline") {
    liveAlerts.push({
      id: "live-olt-offline",
      severity: "critical",
      timestamp: capturedAt,
      target: oltName,
      description: oltError
        ? `OLT connection failed: ${oltError}`
        : "VSOL OLT is offline.",
      status: "live",
      source: "live",
      type: "olt_offline",
    });
  } else if (oltSnapshot) {
    if (oltLosOnus && oltLosOnus > 0) {
      liveAlerts.push({
        id: "live-onu-los",
        severity: "critical",
        timestamp: capturedAt,
        target: oltName,
        description: `${oltLosOnus} ONU${oltLosOnus === 1 ? "" : "s"} have loss of signal or very low optical power.`,
        status: "live",
        source: "live",
        type: "onu_los",
      });
    }
    if (oltLowSignalOnus && oltLowSignalOnus > 0) {
      liveAlerts.push({
        id: "live-onu-low-signal",
        severity: "warning",
        timestamp: capturedAt,
        target: oltName,
        description: `${oltLowSignalOnus} ONU${oltLowSignalOnus === 1 ? "" : "s"} have low optical signal (below ${LOW_SIGNAL_DBM} dBm).`,
        status: "live",
        source: "live",
        type: "low_optical_signal",
      });
    }
  }
  if (failedAttempts > 0) {
    liveAlerts.push({
      id: "live-pppoe-auth",
      severity: "warning",
      timestamp: capturedAt,
      target: routerName,
      description: `${failedAttempts} failed PPPoE authentication attempt${failedAttempts === 1 ? "" : "s"} in the router log.`,
      status: "live",
      source: "live",
      type: "pppoe_auth_failed",
    });
  }
  if (overdueInvoices > 0 || expiredCustomers.length > 0) {
    liveAlerts.push({
      id: "live-overdue",
      severity: "warning",
      timestamp: capturedAt,
      target: "Billing",
      description: `${overdueInvoices} overdue invoice${overdueInvoices === 1 ? "" : "s"} and ${expiredCustomers.length} expired account${expiredCustomers.length === 1 ? "" : "s"} need attention.`,
      status: "live",
      source: "live",
      type: "overdue_accounts",
    });
  }
  if (pendingPaymentsList.length > 0) {
    liveAlerts.push({
      id: "live-payment-review",
      severity: "info",
      timestamp: pendingPaymentsList[0]?.submitted_at ?? capturedAt,
      target: "Payments",
      description: `${pendingPaymentsList.length} payment${pendingPaymentsList.length === 1 ? "" : "s"} need verification.`,
      status: "live",
      source: "live",
      type: "payment_verification",
    });
  }
  const backupFailure = monitorLogsRes.rows.find(
    (log) => /backup/i.test(String(log.event_type ?? "")) && log.status !== "ok",
  );
  if (backupFailure) {
    liveAlerts.push({
      id: `live-backup-${backupFailure.id}`,
      severity: "critical",
      timestamp: backupFailure.created_at ?? capturedAt,
      target: "Backup",
      description: backupFailure.message ?? "Backup job failed.",
      status: "live",
      source: "live",
      type: "backup_failure",
    });
  }

  const severityRank: Record<AlertSeverity, number> = {
    critical: 0,
    warning: 1,
    info: 2,
    resolved: 3,
  };
  const mergedAlerts = [...liveAlerts, ...alertRows].sort((a, b) => {
    const rankDiff = severityRank[a.severity] - severityRank[b.severity];
    if (rankDiff !== 0) return rankDiff;
    return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
  });

  // ── System health ────────────────────────────────────────────────────────
  const latestBackupLog = monitorLogsRes.rows.find((log) => /backup/i.test(String(log.event_type ?? "")));
  const backupHealth: { status: HealthStatus; detail: string } = !latestBackupLog
    ? { status: "warning", detail: "No backup job records" }
    : latestBackupLog.status === "ok"
      ? { status: "healthy", detail: `Last backup: ${new Date(latestBackupLog.created_at).toLocaleString("en-PH")}` }
      : { status: "critical", detail: latestBackupLog.message ?? "Backup job failed" };

  const missingSecrets: string[] = [];
  if (!process.env.SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL) missingSecrets.push("SUPABASE_URL");
  if (
    !process.env.SUPABASE_SERVICE_ROLE_KEY &&
    !process.env.SUPABASE_ANON_KEY &&
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    missingSecrets.push("SUPABASE_KEY");
  }
  if (!process.env.MIKROTIK_HOST || !process.env.MIKROTIK_USER || process.env.MIKROTIK_PASS === undefined) {
    missingSecrets.push("MIKROTIK_*");
  }
  if (getSafeBridgeConfig() && !getSafeBridgeConfig()?.token) missingSecrets.push("OLT_BRIDGE_TOKEN");
  if (!process.env.CRON_SECRET) missingSecrets.push("CRON_SECRET");

  const dbRowsCount = devicesRes.rows.length;
  const totalDevices = Math.max(
    dbRowsCount,
    (process.env.MIKROTIK_HOST ? 1 : 0) + (oltConfigured ? 1 : 0),
  );
  const onlineDevices = (routerOnline ? 1 : 0) + (oltStatus === "online" ? 1 : 0);
  const dbOk = customersRes.ok && paymentsRes.ok && billsRes.ok;

  const health: NocOverview["health"] = [
    {
      key: "network_uptime",
      label: "Network Uptime",
      status: routerOnline ? "healthy" : "critical",
      detail: routerOnline ? routerUptime : "Router unreachable",
    },
    {
      key: "bandwidth",
      label: "Bandwidth Utilization",
      status: !routerOnline ? "critical" : totalRxMbps === null ? "warning" : "healthy",
      detail:
        totalRxMbps !== null
          ? `${totalRxMbps} Mbps down / ${totalTxMbps ?? 0} Mbps up`
          : routerOnline
            ? "Traffic sample unavailable"
            : "No data",
    },
    {
      key: "pppoe",
      label: "Active PPPoE Sessions",
      status: !routerOnline ? "critical" : activeSessions > 0 ? "healthy" : "warning",
      detail: `${activeSessions} active session${activeSessions === 1 ? "" : "s"}`,
    },
    {
      key: "devices",
      label: "Devices Monitored",
      status:
        totalDevices === 0
          ? "neutral"
          : onlineDevices === totalDevices
            ? "healthy"
            : onlineDevices > 0
              ? "warning"
              : "critical",
      detail: `${onlineDevices} of ${totalDevices} online`,
    },
    {
      key: "mikrotik",
      label: "MikroTik Health",
      status: !routerOnline
        ? "critical"
        : (cpuLoad ?? 0) >= 80 || (memoryUsedPct ?? 0) >= 85
          ? "warning"
          : "healthy",
      detail: routerOnline
        ? `CPU ${cpuLoad ?? 0}% · RAM ${memoryUsedPct ?? 0}%`
        : "Offline",
    },
    {
      key: "olt",
      label: "OLT Connection",
      status:
        oltStatus === "online" ? "healthy" : oltStatus === "offline" ? "critical" : "warning",
      detail:
        oltStatus === "online"
          ? `Online via ${oltSource === "bridge" ? "bridge" : "SNMP"}`
          : oltStatus === "offline"
            ? "Connection failed"
            : "Not configured",
    },
    {
      key: "database",
      label: "Database",
      status: dbOk ? "healthy" : "critical",
      detail: dbOk ? "Supabase reachable" : "Query failed",
    },
    {
      key: "backup",
      label: "Backup Status",
      status: backupHealth.status,
      detail: backupHealth.detail,
    },
    {
      key: "security",
      label: "Security",
      status: missingSecrets.length === 0 ? "healthy" : "warning",
      detail:
        missingSecrets.length === 0
          ? "Server secrets configured"
          : `Missing: ${missingSecrets.join(", ")}`,
    },
  ];

  const onlinePppoe = activeSessions;
  const offlineSubscribers = Math.max(0, activeCustomers.length - onlinePppoe);

  const overview: NocOverview = {
    capturedAt,
    range,
    subscribers: {
      total: customers.length,
      active: activeCustomers.length,
      disconnected: disconnectedCustomers.length,
      suspended: suspendedCustomers.length,
      expired: expiredCustomers.length,
      newRegistrations,
      newChangePct: pctChange(newRegistrations, previousRegistrations),
      trend: subscriberTrend,
    },
    financial: {
      revenueThisMonth,
      revenueLastMonth,
      revenueChangePct: pctChange(revenueThisMonth, revenueLastMonth),
      collectedPayments,
      outstandingBalance,
      overdueInvoices,
      pendingPayments: pendingPaymentsList.length,
      pendingPaymentsAmount,
    },
    network: {
      onlinePppoe,
      offlineSubscribers,
      activeRouters: routerOnline ? 1 : 0,
      totalRouters: 1,
      onlineOlts: oltStatus === "online" ? 1 : 0,
      totalOlts: 1,
      onlineOnus: oltOnlineOnus ?? 0,
      totalOnus: oltSnapshot ? onuRows.length : lastReading?.totalOnus ?? 0,
      pppoeTrend,
    },
    revenue: {
      period,
      total: revenueTotal,
      previousTotal,
      changePct: pctChange(revenueTotal, previousTotal),
      daily: dailyRevenue,
      weekly: weeklyRevenue,
      monthly: revenueThisMonth,
      annual: annualRevenue,
      series,
    },
    mikrotik: {
      status: !routerOnline ? "offline" : (cpuLoad ?? 0) >= 80 || (memoryUsedPct ?? 0) >= 85 ? "warning" : "online",
      name: routerName,
      ip: li,
      version: routerVersion,
      uptime: routerUptime,
      boardName: resource["board-name"] ?? "Unknown",
      cpuLoad,
      memoryUsedPct,
      usedMemoryMb: routerOnline ? Math.round(usedMemory / 1024 / 1024) : null,
      totalMemoryMb: routerOnline ? Math.round(totalMemory / 1024 / 1024) : null,
      wanStatus,
      wanInterfaces,
      rxMbps: totalRxMbps,
      txMbps: totalTxMbps,
      pppoeServerStatus: routerOnline ? (activeSessions > 0 ? "active" : "inactive") : "unknown",
      activePppoeSessions: routerOnline ? activeSessions : null,
      error: routerError,
    },
    olt: {
      status: oltStatus,
      name: oltName,
      ip: oltIp,
      source: oltSource,
      ponPorts,
      totalOnus: oltSnapshot ? onuRows.length : null,
      onlineOnus: oltOnlineOnus,
      offlineOnus: oltOfflineOnus,
      losOnus: oltLosOnus,
      lowSignalOnus: oltLowSignalOnus,
      averageRxDbm,
      lastSync,
      lastReading,
      error: oltError,
      onus: onuRows,
    },
    pppoe: {
      active: activeSessions,
      failedAttempts,
      disconnected: pppoeDisconnected,
      successRate: pppoeSuccessRate,
      sessions: sessionRows.slice(0, 200),
    },
    activity: activityFeed,
    usage: {
      totalDownloadBytes,
      totalUploadBytes,
      peakRxMbps: rxSeriesValues.length ? Math.max(...rxSeriesValues) : null,
      avgRxMbps: rxSeriesValues.length ? round(sum(rxSeriesValues) / rxSeriesValues.length) : null,
      peakTxMbps: txSeriesValues.length ? Math.max(...txSeriesValues) : null,
      avgTxMbps: txSeriesValues.length ? round(sum(txSeriesValues) / txSeriesValues.length) : null,
      series: usageSeries,
      topSubscribers,
      historical: usageHistorical,
    },
    billingWorkflow: workflow,
    paymentTracking: {
      paidSubscriptions: paidSubscriptionsCount,
      pendingPayments: pendingPaymentsList.length,
      overdueAccounts: overdueInvoices || expiredCustomers.length,
      failedTransactions: failedPayments.length,
      collectionRate,
      pendingAmount: pendingPaymentsAmount,
      verifiedAmount: revenueThisMonth,
    },
    plans: sortedPlans.slice(0, 6),
    mostPopularPlan,
    alerts: mergedAlerts.slice(0, 40),
    health,
  };

  return overview;
}

function getSafeBridgeConfig() {
  try {
    return getVsolOltBridgeConfig();
  } catch {
    return null;
  }
}

export type { WorkflowStatus };
