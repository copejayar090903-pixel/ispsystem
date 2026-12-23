"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  BarChart3,
  CalendarDays,
  ChevronRight,
  Clock,
  Download,
  Gauge,
  Globe,
  RefreshCw,
  Table2,
  TrendingUp,
  Users,
  Wifi,
  Zap,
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
import { toast } from "sonner";
import { KpiCard } from "@/src/components/admin/kpi-card";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Skeleton } from "@/src/components/ui/skeleton";
import { cn } from "@/src/lib/utils";
import type { BandwidthOverview, BandwidthPeriod } from "@/src/lib/bandwidth-overview";

const PERIOD_TABS: Array<{ value: BandwidthPeriod; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const DOWNLOAD_COLOR = "#2563eb";
const UPLOAD_COLOR = "#8b5cf6";

const tooltipStyle = {
  backgroundColor: "#0f172a",
  border: "1px solid #1e293b",
  borderRadius: 12,
  color: "#e2e8f0",
  fontSize: 12,
};

function formatBytes(value: number, digits = 2) {
  const bytes = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : digits)} ${units[unit]}`;
}

function compactBytes(value: number) {
  const bytes = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (bytes === 0) return "0";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function formatRate(value: number | null) {
  if (value === null) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(2)} Gbps`;
  return `${value.toFixed(value >= 100 ? 0 : 1)} Mbps`;
}

function formatDateRange(start: string, end: string) {
  const fmt = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

function PanelHeader({
  icon: Icon,
  title,
  action,
}: {
  icon?: typeof Activity;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
        {Icon ? <Icon className="h-4 w-4 text-blue-600" /> : null}
        {title}
      </h2>
      {action}
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/40">
      {message}
    </div>
  );
}

export default function BandwidthAnalyticsPage() {
  const [period, setPeriod] = useState<BandwidthPeriod>("daily");
  const [trendView, setTrendView] = useState<"month" | "last30">("month");
  const [data, setData] = useState<BandwidthOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const inFlightRef = useRef(false);

  const load = useCallback(async (selectedPeriod: BandwidthPeriod, silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch(`/api/bandwidth/overview?period=${selectedPeriod}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load bandwidth analytics.");
      setData(payload as BandwidthOverview);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to load bandwidth analytics.",
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(period);
  }, [load, period]);

  const exportReport = () => {
    if (!data) return;
    const rows: Array<Array<string | number>> = [
      ["Bandwidth Analytics Report", ""],
      ["Captured at", data.capturedAt],
      ["Router", data.routerName],
      ["Router online", data.routerOnline ? "yes" : "no"],
      ["Period", data.period],
      ["Total download (bytes)", Math.round(data.kpis.totalDownloadBytes)],
      ["Total upload (bytes)", Math.round(data.kpis.totalUploadBytes)],
      ["Peak download (Mbps)", data.kpis.peakDownloadMbps ?? ""],
      ["Peak upload (Mbps)", data.kpis.peakUploadMbps ?? ""],
      ["Average per user (bytes)", Math.round(data.kpis.avgPerUserBytes)],
      ["Active sessions", data.network.activeSessions],
      ["Users online", data.network.usersOnline],
      ["Total subscribers", data.network.totalSubscribers],
      ["Bandwidth utilization (%)", data.network.utilizationPct ?? ""],
      ["", ""],
      ["Usage series", ""],
      ["Label", "Download (bytes)", "Upload (bytes)"],
      ...data.series.map((point) => [point.label, Math.round(point.download), Math.round(point.upload)]),
      ["", ""],
      ["Top bandwidth users", ""],
      ["Customer", "Username", "Plan", "Download (bytes)", "Upload (bytes)", "Total (bytes)"],
      ...data.topUsers.map((user) => [
        user.name,
        user.username,
        user.plan ?? "",
        user.downloadBytes,
        user.uploadBytes,
        user.totalBytes,
      ]),
      ["", ""],
      ["Per plan usage", ""],
      ["Plan", "Download (bytes)", "Upload (bytes)", "Sessions"],
      ...data.planUsage.map((plan) => [
        plan.plan,
        Math.round(plan.downloadBytes),
        Math.round(plan.uploadBytes),
        plan.sessions,
      ]),
      ["", ""],
      ["Detailed traffic report", ""],
      ["Date", "Download (bytes)", "Upload (bytes)", "Total (bytes)", "Avg speed (Mbps)", "Utilization (%)"],
      ...data.dailyReport.map((row) => [
        row.date,
        Math.round(row.downloadBytes),
        Math.round(row.uploadBytes),
        Math.round(row.totalBytes),
        row.avgSpeedMbps,
        row.utilizationPct ?? "",
      ]),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `devcop-bandwidth-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const topUsers = useMemo(() => data?.topUsers ?? [], [data]);
  const topUserMax = Math.max(1, ...topUsers.map((user) => user.totalBytes));

  const trendSeries = data ? data.trend[trendView] : [];
  const totalUsage = data ? data.distribution.downloadBytes + data.distribution.uploadBytes : 0;
  const topShare =
    data && totalUsage > 0
      ? data.distribution.downloadPct >= data.distribution.uploadPct
        ? { pct: data.distribution.downloadPct, label: "Download" }
        : { pct: data.distribution.uploadPct, label: "Upload" }
      : null;

  if (loading && !data) {
    return (
      <>
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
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
        <div className="grid gap-4 xl:grid-cols-12">
          <Skeleton className="h-72 rounded-2xl xl:col-span-5" />
          <Skeleton className="h-72 rounded-2xl xl:col-span-4" />
          <Skeleton className="h-72 rounded-2xl xl:col-span-3" />
        </div>
      </>
    );
  }

  return (
    <>
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Bandwidth Analytics
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Monitor and analyze your network bandwidth usage
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <CalendarDays className="h-4 w-4 text-slate-400" />
            {data ? formatDateRange(data.rangeStart, data.rangeEnd) : "—"}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => void load(period, true)}
            disabled={refreshing}
            aria-label="Refresh bandwidth data"
            title="Refresh bandwidth data"
            className="h-9 w-9"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
          <Button
            onClick={exportReport}
            disabled={!data}
            className="h-9 bg-blue-600 px-4 text-xs font-semibold shadow-sm hover:bg-blue-700"
          >
            <Download className="h-4 w-4" /> Export Report
          </Button>
        </div>
      </div>

      {!data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <span>The bandwidth analytics could not be loaded.</span>
          <Button variant="outline" size="sm" onClick={() => void load(period)}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {!data.routerOnline ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
              <Zap className="h-4 w-4 shrink-0" />
              The MikroTik router could not be read
              {data.routerError ? `: ${data.routerError}` : "."} Charts show saved samples only.
            </div>
          ) : null}

          {/* ── KPI row ──────────────────────────────────────────────────── */}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <KpiCard
              label="Total Download"
              value={formatBytes(data.kpis.totalDownloadBytes)}
              icon={ArrowDownToLine}
              tone="blue"
              change={data.kpis.totalDownloadChangePct}
              detail={data.kpis.detail}
              sparkline={data.trends.download}
            />
            <KpiCard
              label="Total Upload"
              value={formatBytes(data.kpis.totalUploadBytes)}
              icon={ArrowUpFromLine}
              tone="violet"
              change={data.kpis.totalUploadChangePct}
              detail={data.kpis.detail}
              sparkline={data.trends.upload}
            />
            <KpiCard
              label="Peak Download"
              value={formatRate(data.kpis.peakDownloadMbps)}
              icon={Gauge}
              tone="emerald"
              change={data.kpis.peakDownloadChangePct}
              detail={data.kpis.peakDownloadChangePct !== null ? data.kpis.detail : "Live rate"}
              sparkline={data.trends.peakDownload}
            />
            <KpiCard
              label="Peak Upload"
              value={formatRate(data.kpis.peakUploadMbps)}
              icon={Activity}
              tone="amber"
              change={data.kpis.peakUploadChangePct}
              detail={data.kpis.peakUploadChangePct !== null ? data.kpis.detail : "Live rate"}
              sparkline={data.trends.peakUpload}
            />
            <KpiCard
              label="Avg. per User"
              value={formatBytes(data.kpis.avgPerUserBytes)}
              icon={Users}
              tone="emerald"
              change={data.kpis.avgPerUserChangePct}
              detail={data.kpis.detail}
              sparkline={data.trends.avgPerUser}
            />
          </section>

          {/* ── Usage overview / distribution / top users ─────────────────── */}
          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="flex flex-col xl:col-span-6">
              <PanelHeader
                icon={BarChart3}
                title="Bandwidth Usage Overview"
                action={
                  <div className="flex items-center gap-1 rounded-full bg-slate-100 p-1 dark:bg-slate-900">
                    {PERIOD_TABS.map((tab) => (
                      <button
                        key={tab.value}
                        onClick={() => setPeriod(tab.value)}
                        className={cn(
                          "rounded-full px-3 py-1 text-[11px] font-semibold transition",
                          period === tab.value
                            ? "bg-blue-600 text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                }
              />
              <div className="flex flex-wrap items-center gap-4 px-5 pt-3">
                <LegendDot color={DOWNLOAD_COLOR} label="Download" />
                <LegendDot color={UPLOAD_COLOR} label="Upload" />
                <span className="ml-auto text-[11px] text-slate-400">
                  {data.sampleCount} real sample{data.sampleCount === 1 ? "" : "s"} saved
                </span>
              </div>
              <div className="h-64 px-3 pb-4 pt-2">
                {data.historyReady && data.series.some((point) => point.download + point.upload > 0) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="bwUsageDownload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={DOWNLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={DOWNLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="bwUsageUpload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={UPLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={UPLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                        minTickGap={24}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tickFormatter={(value: number) => compactBytes(value)}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={{ color: "#94a3b8" }}
                        formatter={(value, name) => [
                          formatBytes(Number(value)),
                          name === "download" ? "Download" : "Upload",
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="download"
                        stroke={DOWNLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwUsageDownload)"
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="upload"
                        stroke={UPLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwUsageUpload)"
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <ChartEmpty
                    message={
                      data.routerOnline
                        ? "Usage history builds as samples are saved. The dashboard saves one real traffic sample every 30 seconds. KPI cards show the live session totals."
                        : "No saved samples for this period yet."
                    }
                  />
                )}
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-3">
              <PanelHeader icon={Activity} title="Traffic Distribution" />
              <div className="flex flex-1 flex-col items-center gap-4 px-5 pb-5 pt-3 sm:flex-row">
                <div className="relative h-40 w-40 shrink-0">
                  {totalUsage > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={[
                            { name: "Download", value: data.distribution.downloadBytes, color: DOWNLOAD_COLOR },
                            { name: "Upload", value: data.distribution.uploadBytes, color: UPLOAD_COLOR },
                          ].filter((item) => item.value > 0)}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={50}
                          outerRadius={72}
                          paddingAngle={2}
                          strokeWidth={0}
                        >
                          <Cell fill={DOWNLOAD_COLOR} />
                          <Cell fill={UPLOAD_COLOR} />
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-full items-center justify-center rounded-full border-[14px] border-slate-100 text-[11px] text-slate-400 dark:border-slate-800">
                      No data
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {topShare ? `${topShare.pct}%` : "—"}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">
                      {topShare?.label ?? "No usage"}
                    </span>
                  </div>
                </div>
                <div className="w-full min-w-0 flex-1 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <LegendDot color={DOWNLOAD_COLOR} label="Download" />
                    <span className="shrink-0 text-right">
                      <span className="block font-bold tabular-nums text-slate-900 dark:text-white">
                        {data.distribution.downloadPct}%
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        {formatBytes(data.distribution.downloadBytes)}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <LegendDot color={UPLOAD_COLOR} label="Upload" />
                    <span className="shrink-0 text-right">
                      <span className="block font-bold tabular-nums text-slate-900 dark:text-white">
                        {data.distribution.uploadPct}%
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        {formatBytes(data.distribution.uploadBytes)}
                      </span>
                    </span>
                  </div>
                  <p className="border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-slate-800">
                    {data.historyReady ? "Measured from saved samples." : "From current active sessions."}
                  </p>
                </div>
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-3">
              <PanelHeader
                icon={TrendingUp}
                title="Top Bandwidth Users"
                action={
                  <Link
                    href="/admin/pppoe"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
                  >
                    View All <ChevronRight className="h-3 w-3" />
                  </Link>
                }
              />
              <div className="flex flex-1 flex-col gap-3 px-5 pb-5 pt-3">
                {topUsers.length === 0 ? (
                  <ChartEmpty message="No active PPPoE sessions to rank yet." />
                ) : (
                  topUsers.map((user, index) => (
                    <div key={user.username} className="flex items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                            {user.name}
                          </span>
                          <span className="shrink-0 text-[11px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
                            {formatBytes(user.totalBytes)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full bg-blue-600"
                              style={{
                                width: `${Math.max(4, Math.round((user.totalBytes / topUserMax) * 100))}%`,
                              }}
                            />
                          </div>
                          {user.plan ? (
                            <span className="shrink-0 text-[10px] text-slate-400">{user.plan}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* ── Trend / per plan / network stats ─────────────────────────── */}
          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="flex flex-col xl:col-span-5">
              <PanelHeader
                icon={TrendingUp}
                title="Bandwidth Trend"
                action={
                  <select
                    value={trendView}
                    onChange={(event) => setTrendView(event.target.value as "month" | "last30")}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    aria-label="Trend range"
                  >
                    <option value="month">This Month</option>
                    <option value="last30">Last 30 Days</option>
                  </select>
                }
              />
              <div className="flex flex-wrap items-center justify-end gap-4 px-5 pt-2">
                <LegendDot color={DOWNLOAD_COLOR} label="Download" />
                <LegendDot color={UPLOAD_COLOR} label="Upload" />
              </div>
              <div className="h-56 px-3 pb-4 pt-2">
                {data.historyReady && trendSeries.some((point) => point.download + point.upload > 0) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="bwTrendDownload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={DOWNLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={DOWNLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="bwTrendUpload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={UPLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={UPLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tickFormatter={(value: number) => compactBytes(value)}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={{ color: "#94a3b8" }}
                        formatter={(value, name) => [
                          formatBytes(Number(value)),
                          name === "download" ? "Download" : "Upload",
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="download"
                        stroke={DOWNLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwTrendDownload)"
                        dot={{ r: 2.5, fill: DOWNLOAD_COLOR, strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="upload"
                        stroke={UPLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwTrendUpload)"
                        dot={{ r: 2.5, fill: UPLOAD_COLOR, strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <ChartEmpty message="Weekly trend appears after real samples are saved." />
                )}
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-4">
              <PanelHeader icon={Globe} title="Per Plan Usage" />
              <div className="flex flex-wrap items-center justify-end gap-4 px-5 pt-2">
                <LegendDot color={DOWNLOAD_COLOR} label="Download" />
                <LegendDot color={UPLOAD_COLOR} label="Upload" />
              </div>
              <div className="h-56 px-3 pb-4 pt-2">
                {data.planUsage.length === 0 ? (
                  <ChartEmpty message="No active PPPoE sessions to measure per plan." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.planUsage}
                      margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      barGap={4}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="plan"
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tickFormatter={(value: number) => compactBytes(value)}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(148,163,184,0.12)" }}
                        contentStyle={tooltipStyle}
                        labelStyle={{ color: "#94a3b8" }}
                        formatter={(value, name) => [
                          formatBytes(Number(value)),
                          name === "downloadBytes" ? "Download" : "Upload",
                        ]}
                      />
                      <Bar dataKey="downloadBytes" fill={DOWNLOAD_COLOR} radius={[5, 5, 0, 0]} maxBarSize={26} />
                      <Bar dataKey="uploadBytes" fill={UPLOAD_COLOR} radius={[5, 5, 0, 0]} maxBarSize={26} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-3">
              <PanelHeader icon={Zap} title="Network Statistics" />
              <div className="flex flex-1 flex-col gap-3 px-5 pb-5 pt-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                      <Users className="h-4 w-4" />
                    </span>
                    Active Sessions
                  </span>
                  <span className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {data.network.activeSessions.toLocaleString("en-PH")}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300">
                      <Wifi className="h-4 w-4" />
                    </span>
                    Internet Users Online
                  </span>
                  <span className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {data.network.usersOnline.toLocaleString("en-PH")}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-50 text-orange-500 dark:bg-orange-500/10 dark:text-orange-300">
                      <Users className="h-4 w-4" />
                    </span>
                    Total Subscribers
                  </span>
                  <span className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {data.network.totalSubscribers.toLocaleString("en-PH")}
                  </span>
                </div>
                <div className="mt-1 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-900/40">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                        <Gauge className="h-4 w-4" />
                      </span>
                      Bandwidth Utilization
                    </span>
                    <span className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                      {data.network.utilizationPct !== null
                        ? `${data.network.utilizationPct}%`
                        : "—"}
                    </span>
                  </div>
                  <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-200/70 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{
                        width: `${Math.min(100, Math.max(0, data.network.utilizationPct ?? 0))}%`,
                      }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    {data.network.currentDownloadMbps !== null
                      ? `${formatRate(data.network.currentDownloadMbps)} download / ${formatRate(
                          data.network.currentUploadMbps,
                        )} upload`
                      : "Live rate not measured yet"}
                    {data.network.capacityMbps > 0
                      ? ` · ${data.network.capacityMbps} Mbps subscribed capacity`
                      : ""}
                  </p>
                </div>
                <Link
                  href="/admin/topology"
                  className="mt-auto inline-flex items-center justify-center gap-1 pt-2 text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
                >
                  View Network Topology <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </Card>
          </div>

          {/* ── Detailed report / by time ─────────────────────────────────── */}
          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="flex flex-col xl:col-span-7">
              <PanelHeader
                icon={Table2}
                title="Detailed Traffic Report"
                action={
                  <Link
                    href="/admin/reports"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
                  >
                    View Full Report <ChevronRight className="h-3 w-3" />
                  </Link>
                }
              />
              <div className="flex-1 overflow-x-auto px-2 pb-3 pt-2">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead>
                    <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2 text-right">Download</th>
                      <th className="px-3 py-2 text-right">Upload</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Avg. Speed</th>
                      <th className="px-3 py-2 text-right">Utilization</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.dailyReport.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-10 text-center text-slate-500">
                          No daily traffic samples saved yet.
                        </td>
                      </tr>
                    ) : (
                      data.dailyReport.map((row) => (
                        <tr key={row.date} className="border-t border-slate-100 dark:border-slate-800/70">
                          <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                            {row.label}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {formatBytes(row.downloadBytes)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {formatBytes(row.uploadBytes)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatBytes(row.totalBytes)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {formatRate(row.avgSpeedMbps)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                              {row.utilizationPct !== null ? `${row.utilizationPct}%` : "—"}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-400 dark:border-slate-800">
                Each row is a full day measured from saved router counter samples.
              </p>
            </Card>

            <Card className="flex flex-col xl:col-span-5">
              <PanelHeader icon={Clock} title="Bandwidth by Time" />
              <div className="flex flex-wrap items-center justify-end gap-4 px-5 pt-2">
                <LegendDot color={DOWNLOAD_COLOR} label="Download" />
                <LegendDot color={UPLOAD_COLOR} label="Upload" />
              </div>
              <div className="h-60 px-3 pb-4 pt-2">
                {data.byTime.length === 0 ? (
                  <ChartEmpty message="Hourly usage appears after two or more samples are saved today." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.byTime} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="bwTimeDownload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={DOWNLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={DOWNLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="bwTimeUpload" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={UPLOAD_COLOR} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={UPLOAD_COLOR} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tickFormatter={(value: number) => compactBytes(value)}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={{ color: "#94a3b8" }}
                        formatter={(value, name) => [
                          formatBytes(Number(value)),
                          name === "download" ? "Download" : "Upload",
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="download"
                        stroke={DOWNLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwTimeDownload)"
                        dot={{ r: 2.5, fill: DOWNLOAD_COLOR, strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="upload"
                        stroke={UPLOAD_COLOR}
                        strokeWidth={2}
                        fill="url(#bwTimeUpload)"
                        dot={{ r: 2.5, fill: UPLOAD_COLOR, strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
