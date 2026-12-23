"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  CreditCard,
  Database,
  Download,
  FileText,
  Gauge,
  HardDrive,
  MemoryStick,
  Printer,
  RefreshCw,
  Router,
  Search,
  Server,
  ShieldCheck,
  Signal,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { KpiCard, type KpiTone } from "@/src/components/admin/kpi-card";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent } from "@/src/components/ui/card";
import { Skeleton } from "@/src/components/ui/skeleton";
import { cn, formatCurrency } from "@/src/lib/utils";
import type {
  AlertSeverity,
  HealthStatus,
  NocOverview,
  NocRange,
  RevenuePeriod,
  WorkflowStatus,
} from "@/src/lib/noc-types";

const POLL_INTERVAL_MS = 30_000;

const PERIOD_TABS: Array<{ value: RevenuePeriod; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const USAGE_RANGE_OPTIONS: Array<{ value: NocRange; label: string }> = [
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "This Month" },
  { value: "90d", label: "Last 90 Days" },
  { value: "12m", label: "Last 12 Months" },
];

const tooltipStyle = {
  backgroundColor: "#0f172a",
  border: "1px solid #1e293b",
  borderRadius: 12,
  color: "#e2e8f0",
  fontSize: 12,
};

function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAgo(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function rangeDateLabel(range: NocRange, end: Date) {
  const days = range === "7d" ? 7 : range === "90d" ? 90 : range === "12m" ? 365 : 30;
  const start = new Date(end.getTime() - (days - 1) * 86400000);
  const fmt = (date: Date) =>
    date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  return `${fmt(start)} - ${fmt(end)}`;
}

const workflowStyles: Record<WorkflowStatus, { text: string; icon: typeof CheckCircle2; iconClass: string }> = {
  completed: { text: "text-emerald-600", icon: CheckCircle2, iconClass: "bg-emerald-100 text-emerald-600" },
  pending: { text: "text-slate-500", icon: Clock, iconClass: "bg-slate-100 text-slate-400" },
  processing: { text: "text-blue-600", icon: RefreshCw, iconClass: "bg-blue-100 text-blue-600" },
  failed: { text: "text-rose-600", icon: AlertTriangle, iconClass: "bg-rose-100 text-rose-600" },
};

const severityStyles: Record<AlertSeverity, { dot: string; text: string; label: string }> = {
  critical: { dot: "bg-rose-500", text: "text-rose-600", label: "Critical" },
  warning: { dot: "bg-amber-500", text: "text-amber-600", label: "Warning" },
  info: { dot: "bg-blue-500", text: "text-blue-600", label: "Info" },
  resolved: { dot: "bg-emerald-500", text: "text-emerald-600", label: "Resolved" },
};

const healthStyles: Record<HealthStatus, { color: string; bg: string }> = {
  healthy: { color: "text-emerald-600", bg: "bg-emerald-100 text-emerald-600" },
  warning: { color: "text-amber-600", bg: "bg-amber-100 text-amber-600" },
  critical: { color: "text-rose-600", bg: "bg-rose-100 text-rose-600" },
  neutral: { color: "text-slate-500", bg: "bg-slate-100 text-slate-500" },
};

const healthIcons: Record<string, typeof Activity> = {
  network_uptime: Activity,
  bandwidth: Gauge,
  pppoe: Users,
  devices: Server,
  mikrotik: Router,
  olt: Signal,
  database: Database,
  backup: HardDrive,
  security: ShieldCheck,
};

function DonutGauge({ value, label, color }: { value: number | null; label: string; color: string }) {
  const pct = Math.max(0, Math.min(100, value ?? 0));
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const dash = (pct / 100) * circumference;
  return (
    <div className="flex flex-col items-center">
      <div className="relative h-[88px] w-[88px]">
        <svg viewBox="0 0 88 88" className="h-full w-full -rotate-90">
          <circle cx="44" cy="44" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="8" />
          <circle
            cx="44"
            cy="44"
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference - dash}`}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-base font-bold tabular-nums text-slate-900">
            {value !== null ? `${value}%` : "—"}
          </span>
        </div>
      </div>
      <span className="mt-1 text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</span>
    </div>
  );
}

function PanelHeader({
  icon: Icon,
  iconClass,
  title,
  action,
}: {
  icon?: typeof Activity;
  iconClass?: string;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-5 pt-4">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
        {Icon ? <Icon className={cn("h-4 w-4", iconClass ?? "text-blue-600")} /> : null}
        {title}
      </h3>
      {action}
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<NocOverview | null>(null);
  const [range, setRange] = useState<NocRange>("30d");
  const [revenuePeriod, setRevenuePeriod] = useState<RevenuePeriod>("daily");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<"all" | AlertSeverity>("all");
  const [modal, setModal] = useState<"router" | "olt" | "onus" | null>(null);
  const [onuSearch, setOnuSearch] = useState("");
  const [acknowledging, setAcknowledging] = useState<string | null>(null);
  const queryKey = `${range}|${revenuePeriod}`;
  const queryRef = useRef(queryKey);
  queryRef.current = queryKey;
  const inFlightRef = useRef(false);

  const load = useCallback(async (activeRange: NocRange, activePeriod: RevenuePeriod, silent = false) => {
    const activeKey = `${activeRange}|${activePeriod}`;
    if (silent && inFlightRef.current) return;
    inFlightRef.current = true;
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch(
        `/api/noc/overview?range=${activeRange}&period=${activePeriod}`,
        { cache: "no-store" },
      );
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load NOC overview.");
      if (queryRef.current !== activeKey) return;
      setData(payload as NocOverview);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load NOC overview.");
    } finally {
      inFlightRef.current = false;
      if (queryRef.current === activeKey) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(range, revenuePeriod);
  }, [load, range, revenuePeriod]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load(range, revenuePeriod, true);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [load, range, revenuePeriod]);

  const acknowledgeAlert = async (id: string) => {
    setAcknowledging(id);
    try {
      const res = await fetch("/api/network/alerts/acknowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      if (res.ok) await load(range, revenuePeriod, true);
    } finally {
      setAcknowledging(null);
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const rows: Array<[string, string, string]> = [
      ["Section", "Metric", "Value"],
      ["Subscribers", "Total", String(data.subscribers.total)],
      ["Subscribers", "Active", String(data.subscribers.active)],
      ["Subscribers", "Disconnected", String(data.subscribers.disconnected)],
      ["Subscribers", "Expired", String(data.subscribers.expired)],
      ["Subscribers", "New registrations (" + data.range + ")", String(data.subscribers.newRegistrations)],
      ["Financial", "Revenue this month", String(data.financial.revenueThisMonth)],
      ["Financial", "Collected payments", String(data.financial.collectedPayments)],
      ["Financial", "Outstanding balance", String(data.financial.outstandingBalance)],
      ["Financial", "Overdue invoices", String(data.financial.overdueInvoices)],
      ["Financial", "Pending payments", String(data.financial.pendingPayments)],
      ["Network", "Online PPPoE sessions", String(data.network.onlinePppoe)],
      ["Network", "Offline subscribers", String(data.network.offlineSubscribers)],
      ["Network", "Active routers", `${data.network.activeRouters}/${data.network.totalRouters}`],
      ["Network", "Online OLTs", `${data.network.onlineOlts}/${data.network.totalOlts}`],
      ["Network", "Online ONUs", `${data.network.onlineOnus}/${data.network.totalOnus}`],
      ["Revenue", "Period", data.revenue.period],
      ["Revenue", "Period total", String(data.revenue.total)],
      ["Revenue", "Daily", String(data.revenue.daily)],
      ["Revenue", "Weekly", String(data.revenue.weekly)],
      ["Revenue", "Monthly", String(data.revenue.monthly)],
      ["Revenue", "Annual", String(data.revenue.annual)],
      ["MikroTik", "Router", data.mikrotik.name],
      ["MikroTik", "Status", data.mikrotik.status],
      ["MikroTik", "Version", data.mikrotik.version],
      ["MikroTik", "CPU %", String(data.mikrotik.cpuLoad ?? "")],
      ["MikroTik", "Memory %", String(data.mikrotik.memoryUsedPct ?? "")],
      ["MikroTik", "Uptime", data.mikrotik.uptime],
      ["OLT", "Status", data.olt.status],
      ["OLT", "Source", data.olt.source ?? ""],
      ["OLT", "Total ONUs", String(data.olt.totalOnus ?? "")],
      ["OLT", "Online ONUs", String(data.olt.onlineOnus ?? "")],
      ["OLT", "LOS ONUs", String(data.olt.losOnus ?? "")],
      ["PPPoE", "Active sessions", String(data.pppoe.active)],
      ["PPPoE", "Failed attempts", String(data.pppoe.failedAttempts)],
      ["PPPoE", "Auth success rate", String(data.pppoe.successRate ?? "")],
      ...data.plans.map(
        (plan) =>
          ["Plan", plan.planName, `${plan.subscribers} subscribers / ${plan.revenue}`] as [string, string, string],
      ),
      ...data.alerts.map(
        (alert) =>
          ["Alert", `${alert.severity} · ${alert.target}`, alert.description] as [string, string, string],
      ),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `devcop-noc-${data.range}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const pppoeDonut = useMemo(() => {
    if (!data) return [];
    return [
      { name: "Successful", value: data.pppoe.active, color: "#10b981" },
      { name: "Failed", value: data.pppoe.failedAttempts, color: "#f43f5e" },
      { name: "Disconnected", value: data.pppoe.disconnected, color: "#cbd5e1" },
    ];
  }, [data]);

  const donutData = pppoeDonut.filter((item) => item.value > 0);

  const filteredAlerts = useMemo(() => {
    if (!data) return [];
    if (alertFilter === "all") return data.alerts;
    return data.alerts.filter((alert) => alert.severity === alertFilter);
  }, [data, alertFilter]);

  const filteredOnus = useMemo(() => {
    if (!data) return [];
    const search = onuSearch.trim().toLowerCase();
    if (!search) return data.olt.onus;
    return data.olt.onus.filter((onu) =>
      [onu.serial, onu.pon, onu.onuId].some((value) => (value ?? "").toLowerCase().includes(search)),
    );
  }, [data, onuSearch]);

  if (loading && !data) {
    return (
      <>
        <div className="flex items-center justify-between">
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-9 w-64" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-32 rounded-2xl" />
          ))}
        </div>
        <div className="grid gap-4 xl:grid-cols-12">
          <Skeleton className="h-80 rounded-2xl xl:col-span-6" />
          <Skeleton className="h-80 rounded-2xl xl:col-span-3" />
          <Skeleton className="h-80 rounded-2xl xl:col-span-3" />
        </div>
      </>
    );
  }

  if (!data) {
    return (
      <>
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <Card className="border-rose-200">
          <CardContent className="flex flex-col items-start gap-3 py-6">
            <p className="text-sm font-medium text-rose-700">
              {error ?? "The dashboard data could not be loaded."}
            </p>
            <Button variant="outline" onClick={() => void load(range, revenuePeriod)}>
              <RefreshCw className="h-4 w-4" /> Try again
            </Button>
          </CardContent>
        </Card>
      </>
    );
  }

  const capturedDate = new Date(data.capturedAt);
  const revenueSpark = data.revenue.series.slice(-14).map((point) => point.revenue);
  const pendingSpark = data.revenue.series.slice(-14).map((point) => point.pending);
  const usageSeries = data.usage.series.slice(-60);
  const pppoeSuccess = data.pppoe.successRate;

  const paymentTotal = Math.max(
    1,
    data.paymentTracking.paidSubscriptions +
      data.paymentTracking.pendingPayments +
      data.paymentTracking.overdueAccounts +
      data.paymentTracking.failedTransactions,
  );
  const paymentPct = (value: number) => `${Math.round((value / paymentTotal) * 1000) / 10}%`;

  const planMaxRevenue = Math.max(...data.plans.map((plan) => plan.revenue), 1);
  const planColors = ["bg-blue-600", "bg-indigo-500", "bg-violet-500", "bg-sky-400", "bg-purple-300", "bg-slate-300"];

  const topKpis: Array<{
    label: string;
    value: string | number;
    icon: typeof Users;
    tone: KpiTone;
    change?: number | null;
    detail?: string;
    sparkline?: number[];
    href: string;
  }> = [
    {
      label: "Total Subscribers",
      value: data.subscribers.total,
      icon: Users,
      tone: "blue",
      change: data.subscribers.newChangePct,
      detail: "new registrations",
      sparkline: data.subscribers.trend,
      href: "/admin/customers",
    },
    {
      label: "Total Revenue (This Month)",
      value: formatCurrency(data.financial.revenueThisMonth),
      icon: Wallet,
      tone: "emerald",
      change: data.financial.revenueChangePct,
      detail: "from last month",
      sparkline: revenueSpark,
      href: "/admin/payments",
    },
    {
      label: "Collected Payments",
      value: formatCurrency(data.financial.collectedPayments),
      icon: CreditCard,
      tone: "violet",
      change: data.revenue.changePct,
      detail: "vs previous period",
      sparkline: revenueSpark,
      href: "/admin/payments",
    },
    {
      label: "Outstanding Balance",
      value: formatCurrency(data.financial.outstandingBalance),
      icon: AlertCircle,
      tone: "amber",
      detail: `${data.financial.overdueInvoices} overdue invoice${data.financial.overdueInvoices === 1 ? "" : "s"}`,
      sparkline: pendingSpark,
      href: "/admin/billing",
    },
    {
      label: "Active Connections",
      value: data.network.onlinePppoe,
      icon: CheckCircle2,
      tone: "emerald",
      detail: `${data.network.offlineSubscribers} offline · ${data.subscribers.active} active`,
      sparkline: data.network.pppoeTrend,
      href: "/admin/pppoe",
    },
  ];

  return (
    <>
      {/* ── Page header ───────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
            <Link href="/admin/dashboard" className="hover:text-blue-600">Home</Link>
            <ChevronRight className="h-3 w-3" />
            <span className="font-medium text-slate-700">Dashboard</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm">
            <CalendarDays className="h-4 w-4 text-slate-400" />
            {rangeDateLabel(range, capturedDate)}
            <span className="hidden text-[10px] font-normal text-slate-400 lg:inline">
              · Updated {capturedDate.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" })}
            </span>
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => void load(range, revenuePeriod, true)}
            disabled={refreshing}
            aria-label="Refresh network statistics"
            title="Refresh network statistics"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => window.print()}
            aria-label="Export PDF"
            title="Export PDF"
          >
            <Printer className="h-4 w-4" />
          </Button>
          <Button
            onClick={exportCsv}
            className="h-9 bg-blue-600 px-4 text-xs font-semibold shadow-sm hover:bg-blue-700"
          >
            <Download className="h-4 w-4" /> Export Report
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error} Showing the last data loaded.
        </div>
      ) : null}

      {/* ── Top KPI row ───────────────────────────────────────────────── */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {topKpis.map((kpi) => (
          <KpiCard
            key={kpi.label}
            label={kpi.label}
            value={kpi.value}
            icon={kpi.icon}
            tone={kpi.tone}
            change={kpi.change}
            detail={kpi.detail}
            sparkline={kpi.sparkline}
            href={kpi.href}
          />
        ))}
      </section>

      {/* ── Row 2: Revenue + MikroTik + OLT ───────────────────────────── */}
      <section className="grid gap-4 xl:grid-cols-12">
        <Card className="flex flex-col xl:col-span-6">
          <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <BarChart3 className="h-4 w-4 text-blue-600" /> Revenue Overview
              </h3>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums tracking-tight text-slate-900">
                  {formatCurrency(data.revenue.total)}
                </span>
                {data.revenue.changePct !== null ? (
                  <span
                    className={cn(
                      "text-xs font-semibold",
                      data.revenue.changePct >= 0 ? "text-emerald-600" : "text-rose-600",
                    )}
                  >
                    {data.revenue.changePct >= 0 ? "↑" : "↓"} {Math.abs(data.revenue.changePct)}% vs previous period
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">No prior period data</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-0.5 rounded-full bg-slate-100 p-1">
              {PERIOD_TABS.map((tab) => (
                <button
                  key={tab.value}
                  onClick={() => setRevenuePeriod(tab.value)}
                  className={cn(
                    "rounded-full px-3 py-1 text-[11px] font-semibold transition",
                    revenuePeriod === tab.value
                      ? "bg-blue-600 text-white shadow-sm"
                      : "text-slate-500 hover:text-slate-800",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 px-3 pb-3 pt-2">
            <div className="h-[230px]">
              {data.revenue.series.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.revenue.series} margin={{ top: 10, right: 14, left: -6, bottom: 0 }}>
                    <defs>
                      <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(value) => `₱${Math.round(Number(value) / 1000)}K`}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value: any) => [formatCurrency(Number(value)), "Verified revenue"]}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      stroke="#2563eb"
                      strokeWidth={2.5}
                      fill="url(#revenueFill)"
                      dot={{ r: 3, fill: "#fff", stroke: "#2563eb", strokeWidth: 2 }}
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  No revenue data for this period.
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-2.5 text-[10px] text-slate-500">
            <span>
              Daily {formatCurrency(data.revenue.daily)} · Weekly {formatCurrency(data.revenue.weekly)} · Monthly{" "}
              {formatCurrency(data.revenue.monthly)} · Annual {formatCurrency(data.revenue.annual)}
            </span>
            <Link href="/admin/reports" className="text-[11px] font-semibold text-blue-600 hover:underline">
              View full report
            </Link>
          </div>
        </Card>

        {/* MikroTik */}
        <Card className="flex flex-col xl:col-span-3">
          <div className="flex items-center justify-between px-5 pt-4">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> Network Health (MikroTik)
            </h3>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
                data.mikrotik.status === "online"
                  ? "bg-emerald-50 text-emerald-700"
                  : data.mikrotik.status === "warning"
                    ? "bg-amber-50 text-amber-700"
                    : "bg-rose-50 text-rose-700",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  data.mikrotik.status === "online"
                    ? "bg-emerald-500"
                    : data.mikrotik.status === "warning"
                      ? "bg-amber-500"
                      : "bg-rose-500",
                )}
              />
              {data.mikrotik.status}
            </span>
          </div>
          <div className="flex flex-1 flex-col px-5 py-3">
            <div className="text-center">
              <p className="text-sm font-bold text-slate-900">{data.mikrotik.name}</p>
              <p className="mt-0.5 text-[11px] font-mono text-slate-500">{data.mikrotik.ip ?? "IP not set"}</p>
              <p className="text-[10px] text-slate-400">RouterOS {data.mikrotik.version}</p>
            </div>
            {data.mikrotik.status === "offline" ? (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700">
                {data.mikrotik.error ?? "Router is unreachable."}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <DonutGauge value={data.mikrotik.cpuLoad} label="CPU Usage" color="#10b981" />
              <DonutGauge value={data.mikrotik.memoryUsedPct} label="RAM Usage" color="#3b82f6" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-semibold">
              <span className="flex items-center justify-center gap-1 rounded-lg bg-slate-50 py-1.5 text-slate-700">
                <ArrowDown className="h-3.5 w-3.5 text-blue-500" />
                {data.mikrotik.rxMbps !== null ? `${data.mikrotik.rxMbps} Mbps` : "—"}
              </span>
              <span className="flex items-center justify-center gap-1 rounded-lg bg-slate-50 py-1.5 text-slate-700">
                <ArrowUp className="h-3.5 w-3.5 text-emerald-500" />
                {data.mikrotik.txMbps !== null ? `${data.mikrotik.txMbps} Mbps` : "—"}
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-[10px] text-slate-500">
              <span>WAN {data.mikrotik.wanStatus} · PPPoE {data.mikrotik.pppoeServerStatus}</span>
              <button
                onClick={() => setModal("router")}
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                View Details →
              </button>
            </div>
          </div>
        </Card>

        {/* OLT */}
        <Card className="flex flex-col xl:col-span-3">
          <div className="flex items-center justify-between px-5 pt-4">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  data.olt.status === "online"
                    ? "bg-emerald-500"
                    : data.olt.status === "offline"
                      ? "bg-rose-500"
                      : "bg-slate-400",
                )}
              />
              OLT Status (VSOL)
            </h3>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
                data.olt.status === "online"
                  ? "bg-emerald-50 text-emerald-700"
                  : data.olt.status === "offline"
                    ? "bg-rose-50 text-rose-700"
                    : "bg-slate-100 text-slate-600",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  data.olt.status === "online"
                    ? "bg-emerald-500"
                    : data.olt.status === "offline"
                      ? "bg-rose-500"
                      : "bg-slate-400",
                )}
              />
              {data.olt.status === "not_configured" ? "Not set" : data.olt.status}
            </span>
          </div>
          <div className="flex flex-1 flex-col px-5 py-3">
            <div className="text-center">
              <p className="text-sm font-bold text-slate-900">{data.olt.name}</p>
              <p className="mt-0.5 text-[11px] font-mono text-slate-500">{data.olt.ip ?? "IP not set"}</p>
            </div>
            {data.olt.error ? (
              <p className="mt-2 line-clamp-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] text-rose-700">
                {data.olt.error}
              </p>
            ) : null}
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-2 py-2 text-center">
                <p className="text-base font-bold tabular-nums text-slate-900">{data.olt.ponPorts.length}</p>
                <p className="text-[9px] font-medium uppercase tracking-wide text-slate-400">PON Ports</p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-2 py-2 text-center">
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {data.olt.totalOnus !== null ? data.olt.totalOnus : data.olt.lastReading?.totalOnus ?? "—"}
                </p>
                <p className="text-[9px] font-medium uppercase tracking-wide text-slate-400">ONUs</p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-2 py-2 text-center">
                <p className="text-base font-bold tabular-nums text-slate-900">
                  {data.olt.onlineOnus !== null ? data.olt.onlineOnus : "—"}
                </p>
                <p className="text-[9px] font-medium uppercase tracking-wide text-slate-400">Online</p>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
              <div className="flex items-end gap-0.5">
                {[10, 18, 12, 22, 16].map((height, index) => (
                  <span
                    key={index}
                    className={cn(
                      "w-1.5 rounded-sm",
                      data.olt.status === "online" && data.olt.averageRxDbm !== null
                        ? "bg-emerald-500"
                        : "bg-slate-300",
                    )}
                    style={{ height }}
                  />
                ))}
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Optical Signal</p>
                <p className="truncate text-xs font-bold text-slate-900">
                  {data.olt.averageRxDbm !== null
                    ? `${data.olt.averageRxDbm} dBm`
                    : data.olt.lastReading?.averageRxDbm !== null && data.olt.lastReading?.averageRxDbm !== undefined
                      ? `${data.olt.lastReading.averageRxDbm} dBm (saved)`
                      : "No reading"}
                </p>
              </div>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-[10px] text-slate-500">
              <span>
                Last sync: {data.olt.lastSync ? formatAgo(data.olt.lastSync) : "never"}
              </span>
              <button
                onClick={() => setModal("olt")}
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                View Details →
              </button>
            </div>
          </div>
        </Card>
      </section>

      {/* ── Row 3: Usage + PPPoE + Billing Workflow ───────────────────── */}
      <section className="grid gap-4 xl:grid-cols-12">
        <Card className="flex flex-col xl:col-span-5">
          <PanelHeader
            icon={Wifi}
            title="Internet Usage Overview"
            action={
              <select
                value={range}
                onChange={(event) => setRange(event.target.value as NocRange)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 outline-none focus:border-blue-400"
              >
                {USAGE_RANGE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            }
          />
          <div className="flex flex-wrap items-center gap-4 px-5 pt-2 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-blue-600" /> Download
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-violet-500" /> Upload
            </span>
            <span className="ml-auto text-[10px] text-slate-400">
              {data.usage.historical ? "Historical samples" : "Live sample only"}
            </span>
          </div>
          <div className="flex-1 px-3 pb-2 pt-2">
            <div className="h-[190px]">
              {usageSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={usageSeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(value) => `${value}M`}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value: any, name: any) => [
                        `${Number(value).toFixed(2)} Mbps`,
                        name === "rxMbps" ? "Download" : "Upload",
                      ]}
                    />
                    <Bar dataKey="rxMbps" fill="#3b82f6" radius={[3, 3, 0, 0]} maxBarSize={10} />
                    <Bar dataKey="txMbps" fill="#8b5cf6" radius={[3, 3, 0, 0]} maxBarSize={10} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  No bandwidth samples yet.
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 px-5 py-2.5 text-[10px] text-slate-500">
            <span>Total download: <strong className="text-slate-700">{formatBytes(data.usage.totalDownloadBytes)}</strong></span>
            <span>Total upload: <strong className="text-slate-700">{formatBytes(data.usage.totalUploadBytes)}</strong></span>
            <span>Peak: <strong className="text-slate-700">{data.usage.peakRxMbps !== null ? `${data.usage.peakRxMbps} Mbps` : "—"}</strong></span>
            <span>Avg: <strong className="text-slate-700">{data.usage.avgRxMbps !== null ? `${data.usage.avgRxMbps} Mbps` : "—"}</strong></span>
          </div>
        </Card>

        <Card className="flex flex-col xl:col-span-3">
          <PanelHeader
            icon={UserCheck}
            title="PPPoE Authentication"
            action={
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" /> Live
              </span>
            }
          />
          <div className="flex flex-1 flex-col px-5 py-3">
            <div className="flex items-center gap-4">
              <div className="relative h-[130px] w-[130px] shrink-0">
                {donutData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={donutData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={44}
                        outerRadius={62}
                        paddingAngle={2}
                        stroke="none"
                      >
                        {donutData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">No data</div>
                )}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-lg font-bold tabular-nums text-slate-900">
                    {pppoeSuccess !== null ? `${pppoeSuccess}%` : "—"}
                  </span>
                  <span className="text-[9px] font-medium uppercase tracking-wide text-slate-400">Success Rate</span>
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" /> Successful
                  </span>
                  <strong className="tabular-nums text-slate-800">{data.pppoe.active.toLocaleString("en-PH")}</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="h-2 w-2 rounded-full bg-rose-500" /> Failed
                  </span>
                  <strong className="tabular-nums text-slate-800">{data.pppoe.failedAttempts.toLocaleString("en-PH")}</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="h-2 w-2 rounded-full bg-slate-300" /> Disconnected
                  </span>
                  <strong className="tabular-nums text-slate-800">{data.pppoe.disconnected.toLocaleString("en-PH")}</strong>
                </div>
              </div>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-[10px] text-slate-500">
              <span>Router: {data.mikrotik.name}</span>
              <Link href="/admin/pppoe" className="text-[11px] font-semibold text-blue-600 hover:underline">
                View PPPoE Sessions →
              </Link>
            </div>
          </div>
        </Card>

        <Card className="flex flex-col xl:col-span-4">
          <PanelHeader
            icon={FileText}
            title="Billing Workflow"
            action={
              <Link href="/admin/billing" className="text-[11px] font-semibold text-blue-600 hover:underline">
                View All →
              </Link>
            }
          />
          <div className="flex-1 space-y-1 px-5 py-3">
            {data.billingWorkflow.map((step) => {
              const style = workflowStyles[step.status];
              const Icon = style.icon;
              return (
                <div key={step.key} className="flex items-center gap-2.5 py-1">
                  <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full", style.iconClass)}>
                    <Icon className={cn("h-3 w-3", step.status === "processing" && "animate-spin")} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-semibold text-slate-800">{step.label}</p>
                    <p className="truncate text-[10px] text-slate-500">{step.detail}</p>
                  </div>
                  <span className={cn("shrink-0 text-[11px] font-semibold capitalize", style.text)}>
                    {step.status}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      </section>

      {/* ── Row 4: Payment Tracking + Plans + Recent Alerts ───────────── */}
      <section className="grid gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <PanelHeader
            icon={CreditCard}
            iconClass="text-emerald-600"
            title="Subscription & Payment Tracking"
            action={
              <Link href="/admin/payments" className="text-[11px] font-semibold text-blue-600 hover:underline">
                View Details →
              </Link>
            }
          />
          <div className="grid grid-cols-2 gap-2 px-5 py-3 sm:grid-cols-4">
            {[
              {
                label: "Paid",
                value: data.paymentTracking.paidSubscriptions,
                pct: paymentPct(data.paymentTracking.paidSubscriptions),
                icon: CheckCircle2,
                iconBg: "bg-emerald-100 text-emerald-600",
                valueClass: "text-slate-900",
                pctClass: "text-emerald-600",
              },
              {
                label: "Pending",
                value: data.paymentTracking.pendingPayments,
                pct: paymentPct(data.paymentTracking.pendingPayments),
                icon: Clock,
                iconBg: "bg-amber-100 text-amber-600",
                valueClass: "text-slate-900",
                pctClass: "text-amber-600",
              },
              {
                label: "Overdue",
                value: data.paymentTracking.overdueAccounts,
                pct: paymentPct(data.paymentTracking.overdueAccounts),
                icon: AlertCircle,
                iconBg: "bg-rose-100 text-rose-600",
                valueClass: "text-slate-900",
                pctClass: "text-rose-600",
              },
              {
                label: "Failed",
                value: data.paymentTracking.failedTransactions,
                pct: paymentPct(data.paymentTracking.failedTransactions),
                icon: AlertTriangle,
                iconBg: "bg-slate-100 text-slate-600",
                valueClass: "text-slate-900",
                pctClass: "text-slate-500",
              },
            ].map((tile) => {
              const Icon = tile.icon;
              return (
                <div key={tile.label} className="rounded-xl border border-slate-100 bg-slate-50/60 p-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className={cn("flex h-5 w-5 items-center justify-center rounded-full", tile.iconBg)}>
                      <Icon className="h-3 w-3" />
                    </span>
                    <span className="text-[10px] font-medium text-slate-500">{tile.label}</span>
                  </div>
                  <p className={cn("mt-1.5 text-lg font-bold tabular-nums leading-none", tile.valueClass)}>
                    {tile.value.toLocaleString("en-PH")}
                  </p>
                  <p className={cn("mt-1 text-[10px] font-semibold", tile.pctClass)}>{tile.pct}</p>
                </div>
              );
            })}
          </div>
          <div className="px-5 pb-3">
            <div className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-[11px]">
              <span className="text-slate-500">Monthly collection rate</span>
              <strong className="text-slate-800">
                {data.paymentTracking.collectionRate !== null ? `${data.paymentTracking.collectionRate}%` : "—"}
              </strong>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-violet-500"
                style={{ width: `${Math.min(100, Math.max(0, data.paymentTracking.collectionRate ?? 0))}%` }}
              />
            </div>
          </div>
        </Card>

        <Card className="xl:col-span-4">
          <PanelHeader
            icon={TrendingUp}
            iconClass="text-violet-600"
            title="Top Plans by Revenue"
            action={
              <span className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-500">
                All Time
              </span>
            }
          />
          <div className="space-y-3 px-5 py-4">
            {data.plans.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No subscription plans found.</div>
            ) : (
              data.plans.slice(0, 5).map((plan, index) => (
                <div key={`${plan.planName}-${index}`}>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate font-medium text-slate-700">
                      {plan.planName}
                      <span className="ml-1 text-slate-400">({plan.subscribers})</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-slate-700">
                      {formatCurrency(plan.revenue)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={cn("h-full rounded-full", planColors[index % planColors.length])}
                      style={{ width: `${Math.max(4, Math.round((plan.revenue / planMaxRevenue) * 100))}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="flex flex-col xl:col-span-4">
          <PanelHeader
            icon={AlertTriangle}
            iconClass="text-rose-500"
            title="Recent Alerts"
            action={
              <div className="flex items-center gap-2">
                <select
                  value={alertFilter}
                  onChange={(event) => setAlertFilter(event.target.value as "all" | AlertSeverity)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 outline-none focus:border-blue-400"
                >
                  <option value="all">All</option>
                  <option value="critical">Critical</option>
                  <option value="warning">Warning</option>
                  <option value="info">Info</option>
                  <option value="resolved">Resolved</option>
                </select>
                <Link href="/admin/network" className="text-[11px] font-semibold text-blue-600 hover:underline">
                  View All →
                </Link>
              </div>
            }
          />
          <div className="max-h-[230px] flex-1 space-y-0.5 overflow-y-auto px-4 py-2">
            {filteredAlerts.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No alerts for this filter.</div>
            ) : (
              filteredAlerts.slice(0, 8).map((alert) => {
                const style = severityStyles[alert.severity];
                return (
                  <div
                    key={alert.id}
                    className="flex items-start gap-2.5 rounded-xl px-1.5 py-2 transition hover:bg-slate-50"
                  >
                    <span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", style.dot)} />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-[10px] font-bold", style.text)}>{style.label}</p>
                      <p className="truncate text-[11px] font-medium text-slate-700">{alert.description}</p>
                      <p className="truncate text-[10px] text-slate-400">{alert.target}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-[10px] text-slate-400">{formatAgo(alert.timestamp)}</span>
                      {alert.source === "database" && alert.status === "open" ? (
                        <button
                          onClick={() => void acknowledgeAlert(alert.id)}
                          disabled={acknowledging === alert.id}
                          className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {acknowledging === alert.id ? "..." : "Ack"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>
      </section>

      {/* ── Bottom: Network Health Overview strip ─────────────────────── */}
      <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-sm">
        <div className="flex items-center gap-4 overflow-x-auto">
          <p className="shrink-0 text-xs font-bold text-slate-900">Network Health Overview:</p>
          <div className="flex flex-1 items-stretch gap-0 divide-x divide-slate-100">
            {data.health.map((item) => {
              const Icon = healthIcons[item.key] ?? Activity;
              const style = healthStyles[item.status];
              const label =
                item.status === "healthy"
                  ? item.key === "backup"
                    ? "Success"
                    : item.key === "security"
                      ? "Secure"
                      : "Healthy"
                  : item.status === "neutral"
                    ? "Not set"
                    : item.status === "warning"
                      ? "Warning"
                      : "Critical";
              return (
                <div key={item.key} className="flex min-w-[150px] flex-1 items-center gap-2.5 px-3 first:pl-0 last:pr-0">
                  <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full", style.bg)}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-medium text-slate-500">{item.label}</p>
                    <p className={cn("truncate text-[11px] font-bold", style.color)}>{label}</p>
                    <p className="truncate text-[9px] text-slate-400" title={item.detail}>
                      {item.detail}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Router Details Modal ──────────────────────────────────────── */}
      {modal === "router" ? (
        <Modal title="MikroTik Router Details" onClose={() => setModal(null)}>
          <div className="grid gap-2 sm:grid-cols-3">
            <InfoTile label="Router name" value={data.mikrotik.name} />
            <InfoTile label="IP address" value={data.mikrotik.ip ?? "—"} />
            <InfoTile label="RouterOS version" value={data.mikrotik.version} />
            <InfoTile label="Board" value={data.mikrotik.boardName} />
            <InfoTile label="Uptime" value={data.mikrotik.uptime} />
            <InfoTile label="WAN status" value={data.mikrotik.wanStatus.toUpperCase()} />
            <InfoTile label="CPU" value={data.mikrotik.cpuLoad !== null ? `${data.mikrotik.cpuLoad}%` : "—"} />
            <InfoTile
              label="RAM"
              value={
                data.mikrotik.memoryUsedPct !== null
                  ? `${data.mikrotik.memoryUsedPct}% (${data.mikrotik.usedMemoryMb}/${data.mikrotik.totalMemoryMb} MB)`
                  : "—"
              }
            />
            <InfoTile
              label="Traffic"
              value={
                data.mikrotik.rxMbps !== null
                  ? `↓ ${data.mikrotik.rxMbps} Mbps · ↑ ${data.mikrotik.txMbps ?? 0} Mbps`
                  : "No sample"
              }
            />
          </div>
          {data.mikrotik.wanInterfaces.length > 0 ? (
            <div className="mt-4">
              <p className="mb-1.5 text-xs font-semibold text-slate-700">WAN interfaces</p>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">Interface</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Download</th>
                      <th className="px-3 py-2 font-medium">Upload</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.mikrotik.wanInterfaces.map((iface) => (
                      <tr key={iface.name}>
                        <td className="px-3 py-2 font-medium text-slate-800">{iface.name}</td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              iface.running ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
                            )}
                          >
                            {iface.running ? "Up" : "Down"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{iface.rxMbps !== null ? `${iface.rxMbps} Mbps` : "—"}</td>
                        <td className="px-3 py-2 text-slate-600">{iface.txMbps !== null ? `${iface.txMbps} Mbps` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          <div className="mt-4">
            <p className="mb-1.5 text-xs font-semibold text-slate-700">
              Active PPPoE sessions ({data.pppoe.sessions.length})
            </p>
            <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="px-3 py-2 font-medium">Username</th>
                    <th className="px-3 py-2 font-medium">IP address</th>
                    <th className="px-3 py-2 font-medium">Uptime</th>
                    <th className="px-3 py-2 font-medium">Router</th>
                    <th className="px-3 py-2 font-medium">Traffic</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.pppoe.sessions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                        No active PPPoE sessions.
                      </td>
                    </tr>
                  ) : (
                    data.pppoe.sessions.map((session) => (
                      <tr key={session.username}>
                        <td className="px-3 py-2 font-medium text-slate-800">{session.username}</td>
                        <td className="px-3 py-2 font-mono text-slate-500">{session.address}</td>
                        <td className="px-3 py-2 text-slate-500">{session.uptime}</td>
                        <td className="px-3 py-2 text-slate-500">{session.router}</td>
                        <td className="px-3 py-2 text-slate-500">
                          ↓ {formatBytes(session.bytesIn)} · ↑ {formatBytes(session.bytesOut)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      ) : null}

      {/* ── OLT Details Modal ─────────────────────────────────────────── */}
      {modal === "olt" ? (
        <Modal title="VSOL OLT Details" onClose={() => setModal(null)}>
          <div className="grid gap-2 sm:grid-cols-3">
            <InfoTile label="OLT device" value={data.olt.name} />
            <InfoTile label="Management IP" value={data.olt.ip ?? "—"} />
            <InfoTile
              label="Connection"
              value={data.olt.status === "online" ? `Online (${data.olt.source ?? "SNMP"})` : data.olt.status}
            />
            <InfoTile label="Total ONUs" value={data.olt.totalOnus !== null ? String(data.olt.totalOnus) : "—"} />
            <InfoTile label="Online ONUs" value={data.olt.onlineOnus !== null ? String(data.olt.onlineOnus) : "—"} />
            <InfoTile label="Offline ONUs" value={data.olt.offlineOnus !== null ? String(data.olt.offlineOnus) : "—"} />
            <InfoTile label="LOS ONUs" value={data.olt.losOnus !== null ? String(data.olt.losOnus) : "—"} />
            <InfoTile label="Low signal ONUs" value={data.olt.lowSignalOnus !== null ? String(data.olt.lowSignalOnus) : "—"} />
            <InfoTile label="Average Rx" value={data.olt.averageRxDbm !== null ? `${data.olt.averageRxDbm} dBm` : "—"} />
          </div>
          {data.olt.error ? (
            <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {data.olt.error}
            </p>
          ) : null}
          {data.olt.status !== "online" && data.olt.lastReading ? (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Showing last saved reading from {formatDateTime(data.olt.lastReading.capturedAt)}:{" "}
              {data.olt.lastReading.totalOnus} ONUs
              {data.olt.lastReading.averageRxDbm !== null
                ? `, average Rx ${data.olt.lastReading.averageRxDbm} dBm`
                : ""}
              .
            </p>
          ) : null}
          <div className="mt-4">
            <p className="mb-1.5 text-xs font-semibold text-slate-700">PON ports</p>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="px-3 py-2 font-medium">PON</th>
                    <th className="px-3 py-2 font-medium">Total</th>
                    <th className="px-3 py-2 font-medium">Online</th>
                    <th className="px-3 py-2 font-medium">Offline</th>
                    <th className="px-3 py-2 font-medium">LOS</th>
                    <th className="px-3 py-2 font-medium">Avg Rx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.olt.ponPorts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                        No live PON port data.
                      </td>
                    </tr>
                  ) : (
                    data.olt.ponPorts.map((port) => (
                      <tr key={port.pon}>
                        <td className="px-3 py-2 font-medium text-slate-800">PON {port.pon}</td>
                        <td className="px-3 py-2 text-slate-600">{port.total}</td>
                        <td className="px-3 py-2 text-emerald-700">{port.online}</td>
                        <td className="px-3 py-2 text-amber-700">{port.offline}</td>
                        <td className="px-3 py-2 text-rose-700">{port.los}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {port.avgRxDbm !== null ? `${port.avgRxDbm} dBm` : "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      ) : null}

      {/* ── ONU List Modal ────────────────────────────────────────────── */}
      {modal === "onus" ? (
        <Modal title="ONU Devices" onClose={() => setModal(null)}>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={onuSearch}
              onChange={(event) => setOnuSearch(event.target.value)}
              placeholder="Search serial, PON, or ONU ID..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-400"
            />
          </div>
          <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Serial</th>
                  <th className="px-3 py-2 font-medium">PON</th>
                  <th className="px-3 py-2 font-medium">ONU ID</th>
                  <th className="px-3 py-2 font-medium">Rx power</th>
                  <th className="px-3 py-2 font-medium">Tx power</th>
                  <th className="px-3 py-2 font-medium">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredOnus.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                      {data.olt.onus.length === 0
                        ? "No live ONU data. OLT may be offline or not configured."
                        : "No ONUs match the search."}
                    </td>
                  </tr>
                ) : (
                  filteredOnus.map((onu, index) => (
                    <tr key={`${onu.serial ?? "onu"}-${onu.pon ?? ""}-${onu.onuId ?? ""}-${index}`}>
                      <td className="px-3 py-2 font-mono text-slate-700">{onu.serial ?? "—"}</td>
                      <td className="px-3 py-2 text-slate-600">{onu.pon ?? "—"}</td>
                      <td className="px-3 py-2 text-slate-600">{onu.onuId ?? "—"}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {onu.rxPowerDbm !== null ? `${onu.rxPowerDbm.toFixed(2)} dBm` : "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {onu.txPowerDbm !== null ? `${onu.txPowerDbm.toFixed(2)} dBm` : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                            onu.signal === "ok"
                              ? "bg-emerald-50 text-emerald-700"
                              : onu.signal === "low"
                                ? "bg-amber-50 text-amber-700"
                                : onu.signal === "los"
                                  ? "bg-rose-50 text-rose-700"
                                  : "bg-slate-100 text-slate-500",
                          )}
                        >
                          {onu.signal === "ok" ? "Good" : onu.signal === "unknown" ? "No reading" : onu.signal}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-0.5 break-words text-xs font-semibold text-slate-800">{value}</p>
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
