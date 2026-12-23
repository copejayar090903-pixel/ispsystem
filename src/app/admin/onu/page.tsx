"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Download,
  Network,
  RefreshCw,
  Search,
  Settings2,
  Signal,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { KpiCard } from "@/src/components/admin/kpi-card";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";
import type { OnuDeviceStatus, OnuOverview } from "@/src/lib/onu-overview";

const STATUS_META: Record<
  OnuDeviceStatus,
  { label: string; badge: string; dot: string; color: string }
> = {
  online: {
    label: "Online",
    badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
    dot: "bg-emerald-500",
    color: "#10b981",
  },
  offline: {
    label: "Offline",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
    dot: "bg-rose-500",
    color: "#f43f5e",
  },
  los: {
    label: "LOS",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
    dot: "bg-rose-400",
    color: "#fb7185",
  },
};

const EVENT_ICON = {
  los: { icon: AlertTriangle, className: "bg-rose-100 text-rose-600" },
  offline: { icon: WifiOff, className: "bg-rose-100 text-rose-600" },
  low_signal: { icon: Signal, className: "bg-amber-100 text-amber-600" },
  olt_offline: { icon: AlertTriangle, className: "bg-rose-100 text-rose-600" },
} as const;

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatPower(value: number | null) {
  return value === null ? "—" : `${value.toFixed(2)} dBm`;
}

function SectionPanel({
  title,
  icon: Icon,
  iconClass = "text-blue-600",
  action,
  className,
  children,
}: {
  title: string;
  icon?: typeof Signal;
  iconClass?: string;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "flex flex-col rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/50 dark:border-slate-800 dark:bg-slate-950 dark:shadow-none",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-5 pb-3 pt-4">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          {Icon ? <Icon className={cn("h-4 w-4", iconClass)} /> : null}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function OnuPage() {
  const [data, setData] = useState<OnuOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const inFlightRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (silent) setScanning(true);
    else setLoading(true);
    try {
      const res = await fetch("/api/onu/overview", { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load ONU overview.");
      setData(payload as OnuOverview);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load ONU overview.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredOnus = useMemo(() => {
    if (!data) return [];
    const query = search.trim().toLowerCase();
    if (!query) return data.onus;
    return data.onus.filter((onu) =>
      [
        onu.serial,
        onu.pon,
        onu.onuId,
        onu.customerName,
        onu.accountNumber,
        ...onu.macAddresses,
        onu.pon && onu.onuId ? `${onu.pon}:${onu.onuId}` : null,
      ].some((value) => (value ?? "").toLowerCase().includes(query)),
    );
  }, [data, search]);

  const exportCsv = () => {
    if (!data) return;
    const header = [
      "Serial",
      "MAC Address",
      "VLAN",
      "PON",
      "ONU ID",
      "PON:ONU",
      "Customer",
      "Account Number",
      "Plan",
      "Rx Power (dBm)",
      "Tx Power (dBm)",
      "Status",
    ];
    const rows = data.onus.map((onu) => [
      onu.serial ?? "",
      onu.macAddresses.join(" | "),
      onu.vlan ?? "",
      onu.pon ?? "",
      onu.onuId ?? "",
      onu.pon && onu.onuId ? `${onu.pon}:${onu.onuId}` : "",
      onu.customerName ?? "",
      onu.accountNumber ?? "",
      onu.planName ?? "",
      onu.rxPowerDbm === null ? "" : onu.rxPowerDbm.toFixed(2),
      onu.txPowerDbm === null ? "" : onu.txPowerDbm.toFixed(2),
      STATUS_META[onu.status].label,
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `devcop-onu-list-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !data) {
    return (
      <>
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-7 w-56 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800" />
            <div className="h-4 w-72 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-900" />
          </div>
          <div className="h-9 w-32 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950"
            />
          ))}
        </div>
        <div className="grid gap-4 xl:grid-cols-12">
          <div className="h-72 animate-pulse rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950 xl:col-span-3" />
          <div className="h-72 animate-pulse rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950 xl:col-span-4" />
          <div className="h-72 animate-pulse rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950 xl:col-span-5" />
        </div>
        <p className="text-center text-xs text-slate-500">Scanning ONUs from the OLT...</p>
      </>
    );
  }

  if (!data) {
    return (
      <>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          ONU Management
        </h1>
        <div className="rounded-2xl border border-rose-200 bg-white p-6 dark:border-rose-900 dark:bg-slate-950">
          <p className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error ?? "The ONU overview could not be loaded."}
          </p>
          <Button variant="outline" className="mt-4" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" /> Try again
          </Button>
        </div>
      </>
    );
  }

  const { counts, olt } = data;
  const captured = new Date(data.capturedAt);
  const donutData = [
    { name: "Online", value: counts.online, color: STATUS_META.online.color },
    { name: "Offline", value: counts.offline, color: STATUS_META.offline.color },
    { name: "LOS", value: counts.los, color: STATUS_META.los.color },
  ];
  const donutNonZero = donutData.filter((item) => item.value > 0);
  const ponAllOnline = data.ponPorts.length > 0 && data.ponPorts.every((port) => port.status === "online");

  return (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            ONU Management
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Monitor and manage ONUs connected to your OLT
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <Network className="h-4 w-4 text-slate-400" />
            {olt.name}
          </span>
          <Button
            onClick={() => void load(true)}
            disabled={scanning || loading}
            className="h-9 bg-blue-600 px-4 text-xs font-semibold shadow-sm hover:bg-blue-700"
          >
            <RefreshCw className={cn("h-4 w-4", scanning && "animate-spin")} />
            {scanning ? "Scanning..." : "Refresh"}
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error} Showing the last data loaded.
        </div>
      ) : null}

      {olt.status !== "online" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-300">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {olt.status === "not_configured"
              ? "The VSOL OLT is not configured. Set VSOL_OLT_HOST and the SNMP community, or set OLT_BRIDGE_URL for the remote bridge."
              : `The VSOL OLT could not be read: ${olt.error ?? "unknown error"}`}
          </span>
          <Link href="/admin/olt" className="font-semibold underline underline-offset-2">
            Open OLT readings
          </Link>
        </div>
      ) : null}

      {/* KPI row */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard
          label="Total ONUs"
          value={counts.total}
          icon={Network}
          tone="blue"
          detail="Registered on the OLT"
        />
        <KpiCard
          label="Online ONUs"
          value={counts.online}
          icon={Wifi}
          tone="emerald"
          detail={counts.onlinePct !== null ? `${counts.onlinePct}% of total` : "No readings yet"}
        />
        <KpiCard
          label="Offline ONUs"
          value={counts.offline}
          icon={WifiOff}
          tone="rose"
          detail="No optical reading"
        />
        <KpiCard
          label="LOS ONUs"
          value={counts.los}
          icon={AlertTriangle}
          tone="violet"
          detail="Loss of signal (≤ -35 dBm)"
        />
        <KpiCard
          label="PON Ports"
          value={olt.ponPorts}
          icon={Signal}
          tone="emerald"
          detail={ponAllOnline ? "All Online" : `${data.ponPorts.filter((p) => p.status !== "online").length} need attention`}
        />
      </section>

      {/* Overview / OLT info / PON ports */}
      <div className="grid gap-4 xl:grid-cols-12">
        <SectionPanel title="ONU Overview" className="xl:col-span-3">
          <div className="flex flex-1 flex-col px-5 pb-5">
            <div className="relative mx-auto h-44 w-44">
              {counts.total > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutNonZero}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={58}
                      outerRadius={80}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {donutNonZero.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center rounded-full border-[14px] border-slate-100 text-xs text-slate-400 dark:border-slate-800">
                  No data
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {counts.onlinePct !== null ? `${counts.onlinePct}%` : "—"}
                </span>
                <span className="text-[11px] font-medium text-slate-500">Online</span>
              </div>
            </div>
            <div className="mt-4 space-y-2 text-xs">
              {donutData.map((item) => (
                <div key={item.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                    {item.name}
                  </span>
                  <span className="font-bold tabular-nums text-slate-900 dark:text-white">{item.value}</span>
                </div>
              ))}
              <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Total</span>
                <span className="font-bold tabular-nums text-slate-900 dark:text-white">{counts.total}</span>
              </div>
              {counts.lowSignal > 0 ? (
                <p className="pt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  {counts.lowSignal} ONU{counts.lowSignal === 1 ? "" : "s"} have low signal (below -27 dBm).
                </p>
              ) : null}
            </div>
          </div>
        </SectionPanel>

        <SectionPanel
          title="OLT Information"
          className="xl:col-span-4"
          action={
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                olt.status === "online"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                  : olt.status === "offline"
                    ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  olt.status === "online" ? "bg-emerald-500" : olt.status === "offline" ? "bg-rose-500" : "bg-amber-500",
                )}
              />
              {olt.status === "online" ? "Online" : olt.status === "offline" ? "Offline" : "Not configured"}
            </span>
          }
        >
          <div className="flex flex-1 flex-col px-5 pb-5">
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-slate-200/70 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/40">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                <Network className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{olt.name}</p>
                <p className="text-[11px] text-slate-500">
                  {olt.source === "bridge"
                    ? "Live via InstaBox OLT bridge"
                    : olt.source === "snmp"
                      ? "Live via server-side SNMP"
                      : "No live source"}
                </p>
              </div>
            </div>
            <dl className="space-y-2.5 text-xs">
              <InfoRow label="Device Name" value={olt.name} />
              <InfoRow label="Management IP" value={olt.ip ?? "—"} mono />
              <InfoRow label="PON Ports" value={String(olt.ponPorts)} />
              <InfoRow label="Registered ONUs" value={String(olt.registeredOnus)} />
              <InfoRow label="Online ONUs" value={String(olt.onlineOnus)} />
              <InfoRow label="Last Sync" value={formatDateTime(olt.lastSync)} />
            </dl>
            <Link
              href="/admin/olt"
              className="mt-4 inline-flex items-center justify-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              View Details <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </SectionPanel>

        <SectionPanel title="PON Port Status" className="xl:col-span-5">
          <div className="flex-1 overflow-x-auto px-2 pb-3">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-2">PON Port</th>
                  <th className="px-3 py-2 text-right">Total ONUs</th>
                  <th className="px-3 py-2 text-right">Online</th>
                  <th className="px-3 py-2 text-right">Offline</th>
                  <th className="px-3 py-2 text-right">Avg Rx</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.ponPorts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                      No PON port readings yet.
                    </td>
                  </tr>
                ) : (
                  data.ponPorts.map((port) => (
                    <tr
                      key={port.pon}
                      className="border-t border-slate-100 dark:border-slate-800/70"
                    >
                      <td className="px-3 py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                        PON {port.pon}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {port.total}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {port.online}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">
                        {port.offline}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {port.avgRxDbm === null ? "—" : `${port.avgRxDbm.toFixed(1)} dBm`}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            port.status === "online"
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                              : port.status === "offline"
                                ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                                : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              port.status === "online"
                                ? "bg-emerald-500"
                                : port.status === "offline"
                                  ? "bg-rose-500"
                                  : "bg-amber-500",
                            )}
                          />
                          {port.status === "online"
                            ? "Online"
                            : port.status === "offline"
                              ? "Offline"
                              : "Warning"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SectionPanel>
      </div>

      {/* ONU list + quick actions */}
      <div className="grid gap-4 xl:grid-cols-12">
        <SectionPanel
          title="ONU List"
          className="xl:col-span-9"
          action={
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search serial, MAC, customer..."
                className="h-8 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
            </div>
          }
        >
          <div className="max-h-[420px] overflow-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-white dark:bg-slate-950">
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2.5">MAC Address</th>
                  <th className="px-3 py-2.5">VLAN</th>
                  <th className="px-3 py-2.5">PON:ONU</th>
                  <th className="px-3 py-2.5">Serial</th>
                  <th className="px-3 py-2.5">Customer</th>
                  <th className="px-3 py-2.5 text-right">Rx Power</th>
                  <th className="px-3 py-2.5 text-right">Tx Power</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredOnus.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      {data.onus.length === 0
                        ? "No ONUs found on the OLT."
                        : "No ONUs match your search."}
                    </td>
                  </tr>
                ) : (
                  filteredOnus.map((onu) => {
                    const meta = STATUS_META[onu.status];
                    return (
                      <tr
                        key={onu.index}
                        className="border-t border-slate-100 hover:bg-slate-50/60 dark:border-slate-800/70 dark:hover:bg-slate-900/40"
                      >
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                          {onu.macAddresses.length > 0 ? (
                            <div>
                              <div>{onu.macAddresses[0]}</div>
                              {onu.macAddresses.length > 1 ? (
                                <div className="text-[10px] text-slate-400">
                                  +{onu.macAddresses.length - 1} more
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{onu.vlan ?? "—"}</td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                          {onu.pon && onu.onuId ? `${onu.pon}:${onu.onuId}` : "—"}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {onu.serial ?? "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {onu.customerName ? (
                            <div>
                              <div className="font-medium text-slate-800 dark:text-slate-100">
                                {onu.customerName}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {onu.accountNumber ?? "—"}
                                {onu.planName ? ` · ${onu.planName}` : ""}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Unmapped</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatPower(onu.rxPowerDbm)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatPower(onu.txPowerDbm)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                              meta.badge,
                            )}
                          >
                            <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
                            {meta.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800">
            <span>
              Showing {filteredOnus.length} of {data.onus.length} ONUs
            </span>
            <span>
              Last scan: {captured.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" })}
            </span>
          </div>
        </SectionPanel>

        <SectionPanel title="Quick Actions" icon={Settings2} className="xl:col-span-3">
          <div className="flex flex-1 flex-col gap-2.5 px-5 pb-5">
            <Button
              onClick={() => void load(true)}
              disabled={scanning || loading}
              className="h-10 w-full justify-start gap-2 bg-blue-600 text-xs font-semibold hover:bg-blue-700"
            >
              <RefreshCw className={cn("h-4 w-4", scanning && "animate-spin")} />
              {scanning ? "Scanning ONUs..." : "Scan ONUs"}
            </Button>
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={data.onus.length === 0}
              className="h-10 w-full justify-start gap-2 text-xs font-semibold"
            >
              <Download className="h-4 w-4" /> Export List
            </Button>
            <Link
              href="/admin/olt"
              className="inline-flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              <Settings2 className="h-4 w-4" /> OLT Settings
            </Link>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              {data.macMatching.message} A scan reads all ONUs from the OLT over SNMP
              and can take about 15 seconds.
            </p>
          </div>
        </SectionPanel>
      </div>

      {/* Recent ONU events */}
      <SectionPanel title="Recent ONU Events" icon={CalendarClock} iconClass="text-blue-600">
        <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
          {data.events.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              No ONU alarms in the latest scan. All reported ONUs are online with normal signal.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-3">
              {data.events.slice(0, 6).map((event) => {
                const iconMeta = EVENT_ICON[event.type];
                const Icon = iconMeta.icon;
                return (
                  <div
                    key={event.id}
                    className="flex items-start gap-3 rounded-xl border border-slate-200/70 bg-slate-50/50 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-900/40"
                  >
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        iconMeta.className,
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {event.label}
                        <span className="text-slate-400"> · </span>
                        <span className="font-mono font-medium text-slate-600 dark:text-slate-300">
                          {event.target}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {formatDateTime(event.timestamp)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <p className="mt-3 text-[11px] text-slate-400">
            Events come from the latest live OLT scan. Timestamps show when the scan ran.
          </p>
        </div>
      </SectionPanel>
    </>
  );
}

function InfoRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0 dark:border-slate-800/70">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd
        className={cn(
          "truncate text-right font-semibold text-slate-800 dark:text-slate-100",
          mono && "font-mono text-[11px]",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
