"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip as ChartTooltip,
  Legend as ChartLegend,
  type ChartOptions,
} from "chart.js";
import { Line } from "react-chartjs-2";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  RefreshCw,
  Router,
  Signal,
  Cpu,
  MemoryStick,
  Clock,
  Users,
  Wifi,
  Bell,
  CalendarClock,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/src/components/admin/page-header";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { Badge } from "@/src/components/ui/badge";
import { Skeleton } from "@/src/components/ui/skeleton";
import { cn, formatCurrency } from "@/src/lib/utils";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, ChartTooltip, ChartLegend);

// ─── Types ────────────────────────────────────────────────────────────────────

type DeadlineCustomer = {
  id: string;
  full_name: string;
  account_number: string;
  pppoe_username: string;
  due_date: string;
  contact_number: string | null;
  days_left: number;
};

type DashboardData = {
  stats: {
    totalCustomers: number;
    activeCustomers: number;
    disconnectedCustomers: number;
    overdueAccounts: number;
    pendingPayments: number;
    monthlyRevenue: number;
    onlinePppoe: number;
    offlinePppoe: number;
  };
  revenueData: Array<{ month: string; revenue: number; target: number }>;
  growthData: Array<{ month: string; customers: number }>;
  deadlineCustomers: DeadlineCustomer[];
};

type MikrotikSnapshot = {
  time: string;
  cpuLoad: number;
  memoryUsedPct: number;
  activeSessions: number;
  rxMbps: number;
  txMbps: number;
};

type MikrotikRealtimeData = {
  ok: boolean;
  timestamp: string;
  error?: string;
  code?: string;
  router?: {
    name: string;
    version: string;
    uptime: string;
    boardName: string;
    platform: string;
  };
  sessions?: {
    active: number;
    list: Array<{ user: string; address: string; uptime: string; callerId: string; bytesIn: number; bytesOut: number }>;
  };
  system?: {
    cpuLoad: number;
    memoryUsedPct: number;
    freeMemoryMb: number;
    totalMemoryMb: number;
    usedMemoryMb: number;
  };
  traffic?: {
    totalRxBytes: number;
    totalTxBytes: number;
    interfaces: Array<{ name: string; type: string; rxBytes: number; txBytes: number }>;
  };
};

// ─── Constants ────────────────────────────────────────────────────────────────

const POLL_INTERVAL_MS   = 3_000;  // 3 second realtime
const MAX_HISTORY_POINTS = 60;     // last 60 points (~3 min window)

// ─── Chart.js helpers ─────────────────────────────────────────────────────────

const AXIS_COLOR = "#94a3b8";
const GRID_COLOR = "rgba(148, 163, 184, 0.18)";

type LineChartSetup = {
  yMax?: number;
  yTick?: (value: number) => string;
  showLegend?: boolean;
  showPoints?: boolean;
  tooltipLabel?: (label: string, value: number) => string;
};

function createLineOptions(setup: LineChartSetup = {}): ChartOptions<"line"> {
  const { yMax, yTick, showLegend = true, showPoints = false, tooltipLabel } = setup;
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 250 },
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: {
        display: showLegend,
        labels: {
          usePointStyle: true,
          pointStyle: "circle",
          boxWidth: 8,
          boxHeight: 8,
          padding: 16,
          color: "#64748b",
          font: { size: 11 },
        },
      },
      tooltip: {
        backgroundColor: "#0f172a",
        titleColor: "#94a3b8",
        bodyColor: "#e2e8f0",
        borderColor: "#1e293b",
        borderWidth: 1,
        cornerRadius: 10,
        padding: 10,
        boxWidth: 8,
        boxHeight: 8,
        usePointStyle: true,
        titleFont: { size: 11 },
        bodyFont: { size: 12 },
        callbacks: tooltipLabel
          ? { label: (ctx) => tooltipLabel(ctx.dataset.label ?? "", Number(ctx.parsed.y ?? 0)) }
          : undefined,
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: {
          color: AXIS_COLOR,
          font: { size: 10 },
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 8,
        },
      },
      y: {
        beginAtZero: true,
        max: yMax,
        grid: { color: GRID_COLOR },
        border: { display: false },
        ticks: {
          color: AXIS_COLOR,
          font: { size: 10 },
          padding: 8,
          callback: yTick ? (value) => yTick(Number(value)) : undefined,
        },
      },
    },
    elements: {
      line: { tension: 0.35, borderWidth: 2 },
      point: showPoints
        ? { radius: 4, hoverRadius: 6, hitRadius: 12 }
        : { radius: 0, hoverRadius: 4, hitRadius: 12 },
    },
  };
}

const cpuOptions = createLineOptions({
  yMax: 100,
  yTick: (value) => `${value}%`,
  tooltipLabel: (label, value) => `${label}: ${value}%`,
});

const trafficOptions = createLineOptions({
  yTick: (value) => `${value} Mbps`,
  tooltipLabel: (label, value) => `${label}: ${value.toFixed(2)} Mbps`,
});

const revenueOptions = createLineOptions({
  showPoints: true,
  yTick: (value) => `₱${Math.round(value / 1000)}k`,
  tooltipLabel: (label, value) => `${label}: ${formatCurrency(value)}`,
});

const growthOptions = createLineOptions({
  showLegend: false,
  showPoints: true,
  tooltipLabel: (_label, value) => `${value.toLocaleString("en-PH")} subscribers`,
});

const healthOptions = createLineOptions({
  showLegend: false,
  showPoints: true,
  tooltipLabel: (_label, value) => `${value.toLocaleString("en-PH")} accounts`,
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

// ─── Dashboard Page ───────────────────────────────────────────────────────────

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  // Customer name mapping for per-client traffic
  const [customerNameMap, setCustomerNameMap] = useState<Record<string, string>>({});

  // MikroTik realtime state
  const [mikrotik, setMikrotik]               = useState<MikrotikRealtimeData | null>(null);
  const [mikrotikHistory, setMikrotikHistory] = useState<MikrotikSnapshot[]>([]);
  const [mikrotikConnected, setMikrotikConnected] = useState<boolean | null>(null);
  const intervalRef  = useRef<ReturnType<typeof setInterval> | null>(null);
  // Store previous cumulative byte counters to compute throughput
  const prevBytesRef = useRef<{ rxBytes: number; txBytes: number; ts: number } | null>(null);

  // Reminder sending state
  const [sendingReminder, setSendingReminder] = useState<Record<string, boolean>>({});

  // ── Dashboard data ─────────────────────────────────────────────────────────
  async function loadDashboardData() {
    setLoading(true);
    try {
      const response = await fetch("/api/dashboard/stats", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Failed to load dashboard data.");
      setData(payload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load dashboard stats.");
    } finally {
      setLoading(false);
    }
  }

  // Load customer name map for per-client traffic display
  async function loadCustomerNames() {
    try {
      const res = await fetch("/api/customers", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const map: Record<string, string> = {};
        (data.customers || []).forEach((c: any) => {
          if (c.pppoe_username && c.full_name) {
            map[c.pppoe_username] = c.full_name;
          }
        });
        setCustomerNameMap(map);
      }
    } catch {
      // Silently fail — usernames will be shown as fallback
    }
  }

  // Send deadline reminder
  async function handleSendReminder(customerId: string, customerName: string) {
    setSendingReminder((prev) => ({ ...prev, [customerId]: true }));
    try {
      const res = await fetch(`/api/billing/reminders/${customerId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: ["email", "sms"] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to send reminder.");
      toast.success(`Reminder sent to ${customerName}`);
    } catch (err: any) {
      toast.error(err.message || "Failed to send reminder.");
    } finally {
      setSendingReminder((prev) => ({ ...prev, [customerId]: false }));
    }
  }

  // ── MikroTik polling ────────────────────────────────────────────────────────
  const pollMikrotik = useCallback(async () => {
    try {
      const res = await fetch("/api/mikrotik/realtime", { cache: "no-store" });
      const payload: MikrotikRealtimeData = await res.json();

      setMikrotik(payload);
      setMikrotikConnected(payload.ok);

      if (payload.ok && payload.system && payload.sessions) {
        const now = new Date();
        const timeLabel = now.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        const nowTs = now.getTime();

        // Compute traffic throughput from byte counter diffs
        const rxBytes = payload.traffic?.totalRxBytes ?? 0;
        const txBytes = payload.traffic?.totalTxBytes ?? 0;
        let rxMbps = 0;
        let txMbps = 0;

        if (prevBytesRef.current) {
          const dtMs  = nowTs - prevBytesRef.current.ts;
          if (dtMs > 0) {
            const dtSec = dtMs / 1000;
            rxMbps = ((rxBytes - prevBytesRef.current.rxBytes) * 8) / dtSec / 1_000_000;
            txMbps = ((txBytes - prevBytesRef.current.txBytes) * 8) / dtSec / 1_000_000;
            // Guard against counter resets or negative diffs
            rxMbps = Math.max(0, parseFloat(rxMbps.toFixed(2)));
            txMbps = Math.max(0, parseFloat(txMbps.toFixed(2)));
          }
        }
        prevBytesRef.current = { rxBytes, txBytes, ts: nowTs };

        setMikrotikHistory((prev) => {
          const next: MikrotikSnapshot = {
            time: timeLabel,
            cpuLoad: payload.system!.cpuLoad,
            memoryUsedPct: payload.system!.memoryUsedPct,
            activeSessions: payload.sessions!.active,
            rxMbps,
            txMbps,
          };
          return [...prev, next].slice(-MAX_HISTORY_POINTS);
        });
      }
    } catch {
      setMikrotikConnected(false);
      setMikrotik({ ok: false, timestamp: new Date().toISOString(), error: "Failed to reach MikroTik." });
    }
  }, []);

  useEffect(() => {
    void loadDashboardData();
    void loadCustomerNames();
  }, []);

  useEffect(() => {
    void pollMikrotik();
    intervalRef.current = setInterval(() => void pollMikrotik(), POLL_INTERVAL_MS);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [pollMikrotik]);

  // ── Chart.js line chart data ────────────────────────────────────────────────
  const cpuMemoryChartData = useMemo(
    () => ({
      labels: mikrotikHistory.map((point) => point.time),
      datasets: [
        {
          label: "CPU Load",
          data: mikrotikHistory.map((point) => point.cpuLoad),
          borderColor: "#2563eb",
          backgroundColor: "rgba(37, 99, 235, 0.08)",
          fill: true,
        },
        {
          label: "Memory Used",
          data: mikrotikHistory.map((point) => point.memoryUsedPct),
          borderColor: "#8b5cf6",
          backgroundColor: "transparent",
          borderDash: [4, 3],
          fill: false,
        },
      ],
    }),
    [mikrotikHistory]
  );

  const trafficChartData = useMemo(
    () => ({
      labels: mikrotikHistory.map((point) => point.time),
      datasets: [
        {
          label: "Download (RX)",
          data: mikrotikHistory.map((point) => point.rxMbps),
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.08)",
          fill: true,
        },
        {
          label: "Upload (TX)",
          data: mikrotikHistory.map((point) => point.txMbps),
          borderColor: "#f97316",
          backgroundColor: "transparent",
          fill: false,
        },
      ],
    }),
    [mikrotikHistory]
  );

  const revenueChartData = useMemo(
    () => ({
      labels: (data?.revenueData ?? []).map((item) => item.month),
      datasets: [
        {
          label: "Collections",
          data: (data?.revenueData ?? []).map((item) => item.revenue),
          borderColor: "#2563eb",
          backgroundColor: "rgba(37, 99, 235, 0.08)",
          fill: true,
        },
        {
          label: "Monthly Target",
          data: (data?.revenueData ?? []).map((item) => item.target),
          borderColor: "#10b981",
          backgroundColor: "transparent",
          borderDash: [6, 4],
          borderWidth: 2,
          fill: false,
        },
      ],
    }),
    [data?.revenueData]
  );

  const growthChartData = useMemo(
    () => ({
      labels: (data?.growthData ?? []).map((item) => item.month),
      datasets: [
        {
          label: "Subscribers",
          data: (data?.growthData ?? []).map((item) => item.customers),
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.08)",
          fill: true,
        },
      ],
    }),
    [data?.growthData]
  );

  const accountHealthData = useMemo(
    () =>
      data
        ? [
            { name: "Total", value: data.stats.totalCustomers, color: "#2563eb" },
            { name: "Active", value: data.stats.activeCustomers, color: "#10b981" },
            { name: "Disconnected", value: data.stats.disconnectedCustomers, color: "#64748b" },
            { name: "Overdue", value: data.stats.overdueAccounts, color: "#f59e0b" },
            { name: "Pending Payment", value: data.stats.pendingPayments, color: "#8b5cf6" },
          ]
        : [],
    [data]
  );

  const accountHealthChartData = useMemo(
    () => ({
      labels: accountHealthData.map((item) => item.name),
      datasets: [
        {
          label: "Accounts",
          data: accountHealthData.map((item) => item.value),
          borderColor: "#2563eb",
          backgroundColor: "rgba(37, 99, 235, 0.08)",
          fill: true,
        },
      ],
    }),
    [accountHealthData]
  );

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Overview of your network and ISP services"
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void loadDashboardData()}
              disabled={loading}
              aria-label="Refresh dashboard data"
              title="Refresh dashboard data"
              size="icon"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
            <Button variant="outline" className="gap-2">
              <CalendarClock className="size-4" />
              Last 24 Hours
            </Button>
          </>
        }
      />

      {loading || !data ? (
        <div className="space-y-6">
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <Skeleton key={i} className="h-24 w-full rounded-2xl" />
            ))}
          </section>
          <div className="grid gap-4 xl:grid-cols-3">
            <Skeleton className="h-96 xl:col-span-2 rounded-2xl" />
            <Skeleton className="h-96 rounded-2xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Stats Grid */}
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Total Subscribers",
                value: data.stats.totalCustomers,
                icon: Users,
                iconClass: "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400",
                detail: "Registered customers",
              },
              {
                label: "Active Users",
                value: data.stats.activeCustomers,
                icon: Wifi,
                iconClass: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400",
                detail: "Active subscriptions",
              },
              {
                label: "Pending / Unpaid",
                value: data.stats.pendingPayments + data.stats.overdueAccounts,
                icon: AlertTriangle,
                iconClass: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
                detail: "Needs attention",
              },
              {
                label: "Network Uptime",
                value: mikrotik?.router?.uptime ? mikrotik.router.uptime : "—",
                icon: Activity,
                iconClass: "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-400",
                detail: mikrotikConnected ? "System online" : "Status unavailable",
              },
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <Card key={stat.label}>
                  <CardContent className="flex items-start justify-between gap-3 p-5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{stat.label}</p>
                      <p className="mt-1.5 truncate text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                        {typeof stat.value === "number" ? stat.value.toLocaleString("en-PH") : stat.value}
                      </p>
                      <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{stat.detail}</p>
                    </div>
                    <div className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", stat.iconClass)}>
                      <Icon className="size-5" />
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </section>

          {/* ── MikroTik Real-time Section ───────────────────────────── */}
          <section className="space-y-4">
            {/* Section header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Router className="h-5 w-5 text-blue-500" />
                <h2 className="text-balance text-base font-bold text-slate-800 dark:text-slate-200">MikroTik Live Monitor</h2>
                <Badge
                  variant={mikrotikConnected === null ? "info" : mikrotikConnected ? "success" : "danger"}
                  className="gap-1 flex items-center text-[11px]"
                >
                  {mikrotikConnected === null ? (
                    <span className="h-2 w-2 rounded-full bg-slate-400 animate-pulse inline-block" />
                  ) : mikrotikConnected ? (
                    <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse inline-block" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-red-500 inline-block" />
                  )}
                  {mikrotikConnected === null ? "Connecting..." : mikrotikConnected ? "Live" : "Offline"}
                </Badge>
                <span className="text-[11px] text-slate-400">
                  Polling every {POLL_INTERVAL_MS / 1000}s
                </span>
              </div>
              {mikrotik?.router && (
                <div className="hidden sm:flex items-center gap-4 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <Router className="h-3.5 w-3.5" />
                    {mikrotik.router.name}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Up: {mikrotik.router.uptime}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">v{mikrotik.router.version}</span>
                </div>
              )}
            </div>

            {/* Connection error banner */}
            {mikrotikConnected === false && (
              <div className="flex items-center gap-3 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20 px-5 py-3.5 text-sm text-red-700 dark:text-red-400">
                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                <span>
                  <strong>MikroTik Offline:</strong>{" "}
                  {mikrotik?.error ?? "Cannot reach router. Check VPN connection."}
                </span>
              </div>
            )}

            {/* Realtime metric cards */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {/* Active Sessions */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Sessions</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {mikrotik?.sessions?.active ?? "—"}
                      </p>
                      <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                        <Wifi className="h-3 w-3" /> PPPoE online
                      </p>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                      <Users className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* CPU Load */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">CPU Load</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {mikrotik?.system?.cpuLoad ?? "—"}{mikrotik?.system ? "%" : ""}
                      </p>
                      <div className="mt-2 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 w-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-700 ${
                            (mikrotik?.system?.cpuLoad ?? 0) > 80
                              ? "bg-red-500"
                              : (mikrotik?.system?.cpuLoad ?? 0) > 50
                              ? "bg-amber-500"
                              : "bg-blue-500"
                          }`}
                          style={{ width: `${mikrotik?.system?.cpuLoad ?? 0}%` }}
                        />
                      </div>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-500 ml-3">
                      <Cpu className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Memory */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Memory Used</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {mikrotik?.system?.memoryUsedPct ?? "—"}{mikrotik?.system ? "%" : ""}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400 font-medium">
                        {mikrotik?.system
                          ? `${mikrotik.system.usedMemoryMb} / ${mikrotik.system.totalMemoryMb} MB`
                          : "Connecting..."}
                      </p>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-violet-500/10 flex items-center justify-center text-violet-500 ml-3">
                      <MemoryStick className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Uptime */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Router Uptime</p>
                      <p className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white leading-tight">
                        {mikrotik?.router?.uptime ?? "—"}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400 font-medium">
                        {mikrotik?.router?.boardName ?? "MikroTik"}
                      </p>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-500">
                      <Clock className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Traffic metric cards */}
            <div className="grid gap-4 sm:grid-cols-2">
              {/* Download RX */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Download (RX)</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {mikrotikHistory.length > 0
                          ? `${mikrotikHistory[mikrotikHistory.length - 1].rxMbps.toFixed(2)}`
                          : "—"}
                        {mikrotikHistory.length > 0 && <span className="text-base font-semibold text-slate-400 ml-1">Mbps</span>}
                      </p>
                      <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                        <ArrowDown className="h-3 w-3" /> Incoming traffic
                      </p>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                      <ArrowDown className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Upload TX */}
              <Card className="relative overflow-hidden">
                <CardContent className="pt-6 pb-5">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Upload (TX)</p>
                      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {mikrotikHistory.length > 0
                          ? `${mikrotikHistory[mikrotikHistory.length - 1].txMbps.toFixed(2)}`
                          : "—"}
                        {mikrotikHistory.length > 0 && <span className="text-base font-semibold text-slate-400 ml-1">Mbps</span>}
                      </p>
                      <p className="mt-1 text-[11px] text-orange-500 dark:text-orange-400 font-medium flex items-center gap-1">
                        <ArrowUp className="h-3 w-3" /> Outgoing traffic
                      </p>
                    </div>
                    <div className="h-10 w-10 rounded-xl bg-orange-500/10 flex items-center justify-center text-orange-500">
                      <ArrowUp className="h-5 w-5" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-4">
              {/* CPU & Memory line chart */}
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-balance text-sm font-semibold">
                        <Signal className="size-4 text-blue-500" />
                        CPU & Memory — Live
                      </CardTitle>
                      <CardDescription className="mt-0.5 text-pretty text-xs tabular-nums">
                        Rolling {MAX_HISTORY_POINTS * (POLL_INTERVAL_MS / 1000)}s window · refreshes every {POLL_INTERVAL_MS / 1000}s
                      </CardDescription>
                    </div>
                    <Badge variant="info" className="gap-1 flex items-center text-[11px]">
                      <Activity className="h-3 w-3 animate-pulse" /> Real-time
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="h-64">
                  {mikrotikHistory.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                      <Signal className="h-8 w-8 animate-pulse" />
                      <p className="text-xs">Collecting data...</p>
                    </div>
                  ) : (
                    <Line data={cpuMemoryChartData} options={cpuOptions} />
                  )}
                </CardContent>
              </Card>

            </div>

            {/* Traffic Throughput Chart — full width */}
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-balance text-sm font-semibold">
                      <ArrowDown className="size-4 text-emerald-500" />
                      Network Traffic — Live Throughput
                    </CardTitle>
                    <CardDescription className="mt-0.5 text-pretty text-xs tabular-nums">
                      Rolling {MAX_HISTORY_POINTS * (POLL_INTERVAL_MS / 1000)}s window · computed from interface byte counter diffs
                    </CardDescription>
                  </div>
                  <Badge variant="info" className="flex items-center gap-1 text-[11px] tabular-nums">
                    <Activity className="size-3 animate-pulse" /> {POLL_INTERVAL_MS / 1000}s refresh
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="h-52">
                {mikrotikHistory.length < 2 ? (
                  <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Signal className="h-8 w-8 animate-pulse" />
                    <p className="text-xs">Collecting traffic data...</p>
                  </div>
                ) : (
                  <Line data={trafficChartData} options={trafficOptions} />
                )}
              </CardContent>
            </Card>

            {/* Per-Client Traffic Table */}
            {mikrotik?.ok && (mikrotik.sessions?.list.length ?? 0) > 0 && (() => {
              const sessions = [...(mikrotik.sessions?.list ?? [])]
                .sort((a, b) => (b.bytesIn + b.bytesOut) - (a.bytesIn + a.bytesOut));
              const maxTotal = Math.max(...sessions.map(s => s.bytesIn + s.bytesOut), 1);

              return (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <CardTitle className="text-sm font-semibold flex items-center gap-2">
                          <Activity className="h-4 w-4 text-blue-500" />
                          Per-Client Traffic Usage
                        </CardTitle>
                        <CardDescription className="text-xs">
                          {mikrotik.sessions!.active} active PPPoE clients · cumulative session data · sorted by usage
                        </CardDescription>
                      </div>
                      <Badge variant="success" className="gap-1 text-[11px]">
                        <Wifi className="h-3 w-3" /> {mikrotik.sessions!.active} online
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs tabular-nums">
                        <thead>
                          <tr className="border-b border-slate-100 dark:border-slate-800">
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px]">#</th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px]">Customer</th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px] hidden sm:table-cell">IP Address</th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px] hidden md:table-cell">Uptime</th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px]">
                              <span className="flex items-center gap-1"><ArrowDown className="h-3 w-3 text-emerald-500" />Download (RX)</span>
                            </th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px]">
                              <span className="flex items-center gap-1"><ArrowUp className="h-3 w-3 text-orange-500" />Upload (TX)</span>
                            </th>
                            <th className="text-left py-2 px-2 text-slate-400 font-semibold uppercase tracking-wide text-[10px] hidden lg:table-cell">Usage Bar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sessions.map((session, i) => {
                            const total = session.bytesIn + session.bytesOut;
                            const pct = Math.round((total / maxTotal) * 100);
                            const rxPct = total > 0 ? Math.round((session.bytesIn / total) * 100) : 0;
                            return (
                              <tr
                                key={`${session.user}-${i}`}
                                className="border-b border-slate-50 dark:border-slate-900 hover:bg-slate-50 dark:hover:bg-slate-900/30 transition-colors"
                              >
                                <td className="py-2.5 px-2 text-slate-400 font-mono">{i + 1}</td>
                                <td className="py-2.5 px-2">
                                  <span className="flex flex-col gap-0.5">
                                    <span className="flex items-center gap-1.5">
                                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0 animate-pulse" />
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[180px]">{customerNameMap[session.user] || session.user}</span>
                                    </span>
                                    {customerNameMap[session.user] && (
                                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 pl-3">{session.user}</span>
                                    )}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2 font-mono text-slate-500 hidden sm:table-cell">{session.address}</td>
                                <td className="py-2.5 px-2 text-slate-500 hidden md:table-cell">{session.uptime}</td>
                                <td className="py-2.5 px-2">
                                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    {formatBytes(session.bytesIn)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2">
                                  <span className="font-semibold text-orange-500 dark:text-orange-400">
                                    {formatBytes(session.bytesOut)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2 hidden lg:table-cell min-w-[120px]">
                                  <div className="relative h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="absolute inset-y-0 left-0 rounded-full bg-emerald-400"
                                      style={{ width: `${rxPct}%`, transition: "width 0.5s ease" }}
                                    />
                                    <div
                                      className="absolute inset-y-0 rounded-full bg-orange-400"
                                      style={{ left: `${rxPct}%`, width: `${100 - rxPct}%`, transition: "width 0.5s ease" }}
                                    />
                                  </div>
                                  <div className="text-[9px] text-slate-400 mt-0.5 text-center">{formatBytes(total)} total</div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex items-center gap-4 mt-3 px-1">
                      <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="h-2.5 w-5 rounded-full bg-emerald-400 inline-block" />
                        ↓ Download (RX)
                      </span>
                      <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="h-2.5 w-5 rounded-full bg-orange-400 inline-block" />
                        ↑ Upload (TX)
                      </span>
                      <span className="ml-auto text-[10px] text-slate-400">Sorted by total usage · refreshes every 3s</span>
                    </div>
                  </CardContent>
                </Card>
              );
            })()}
          </section>

          {/* ── Billing Charts Section ───────────────────────────────── */}
          <section className="grid gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-balance">Monthly Revenue</CardTitle>
                <CardDescription className="text-pretty">Collections compared with monthly targets.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-3 sm:grid-cols-3 mb-4">
                  {[
                    { label: "This Month", value: formatCurrency(data.stats.monthlyRevenue), tone: "text-blue-600" },
                    { label: "Six-Month Collections", value: formatCurrency(data.revenueData.reduce((sum, item) => sum + item.revenue, 0)), tone: "text-emerald-600" },
                    { label: "Six-Month Target", value: formatCurrency(data.revenueData.reduce((sum, item) => sum + item.target, 0)), tone: "text-violet-600" },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-slate-100 dark:border-slate-800 px-4 py-3">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.label}</p>
                      <p className={cn("mt-1 text-lg font-bold tabular-nums", item.tone)}>{item.value}</p>
                    </div>
                  ))}
                </div>
                <div className="h-80">
                  <Line data={revenueChartData} options={revenueOptions} />
                </div>
              </CardContent>
            </Card>
          </section>

          <section className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle className="text-balance">Customer Growth</CardTitle>
                <CardDescription className="text-pretty">Accumulated subscriber count across the last six months.</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <Line data={growthChartData} options={growthOptions} />
              </CardContent>
            </Card>

            {/* Deadline Reminders — Customers due within 3 days */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 text-amber-500" />
                      Deadline Reminders
                    </CardTitle>
                    <CardDescription>Customers due within 3 days — send reminders now.</CardDescription>
                  </div>
                  {data.deadlineCustomers && data.deadlineCustomers.length > 0 && (
                    <Badge variant="danger" className="gap-1 flex items-center">
                      <Bell className="h-3 w-3" /> {data.deadlineCustomers.length}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {!data.deadlineCustomers || data.deadlineCustomers.length === 0 ? (
                  <div className="flex flex-col items-center gap-1 py-8 text-center">
                    <CalendarClock className="size-6 text-slate-300 dark:text-slate-600" />
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300">No customers due within 3 days</p>
                    <p className="text-xs text-slate-400">You are all caught up.</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                    {data.deadlineCustomers.map((cust) => (
                      <div
                        key={cust.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-amber-100 dark:border-amber-500/20 bg-amber-50/50 dark:bg-amber-500/5 p-3 transition-all hover:shadow-sm"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{cust.full_name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{cust.account_number}</p>
                          <p className={`text-[11px] font-semibold mt-0.5 ${
                            cust.days_left <= 0
                              ? "text-rose-600 dark:text-rose-400"
                              : cust.days_left <= 1
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-blue-600 dark:text-blue-400"
                          }`}>
                            {cust.days_left <= 0
                              ? "⚠️ Due today!"
                              : cust.days_left === 1
                              ? "⏰ Due tomorrow"
                              : `📅 ${cust.days_left} days left`}
                          </p>
                        </div>
                        <button
                          disabled={sendingReminder[cust.id]}
                          onClick={() => handleSendReminder(cust.id, cust.full_name)}
                          className={`flex items-center gap-1 rounded-xl px-3 py-2 text-[10px] font-bold uppercase tracking-wider transition-all duration-200 flex-shrink-0 ${
                            sendingReminder[cust.id]
                              ? "bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 cursor-wait"
                              : "bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:hover:bg-amber-500/30 cursor-pointer shadow-sm"
                          }`}
                          title="Send billing reminder via email & SMS"
                        >
                          {sendingReminder[cust.id] ? (
                            <><RefreshCw className="h-3 w-3 animate-spin" /> Sending...</>
                          ) : (
                            <><Send className="h-3 w-3" /> Remind</>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </section>

          {/* Account Health Overview */}
          <section>
            <Card>
              <CardHeader>
                <CardTitle className="text-balance">Account Health Overview</CardTitle>
                <CardDescription className="text-pretty">Customer activity and payment workload at a glance.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(220px,1fr)]">
                  <div className="h-72">
                    <Line data={accountHealthChartData} options={healthOptions} />
                  </div>
                  <div className="grid content-start grid-cols-2 gap-3">
                    {accountHealthData.map((item) => (
                      <div key={item.name} className="rounded-xl border border-slate-100 px-4 py-3 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <span className="size-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.name}</p>
                        </div>
                        <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                          {item.value.toLocaleString("en-PH")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </>
  );
}
