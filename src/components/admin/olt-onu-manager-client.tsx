"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Minus,
  Network,
  Radio,
  RefreshCw,
  Router,
  Search,
  Signal,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";
import type { OnuOverview } from "@/src/lib/onu-overview";

type OnuRow = OnuOverview["onus"][number];
type PonRow = OnuOverview["ponPorts"][number];
type TabKey = "overview" | "onus" | "olts" | "not_linked" | "events" | "tr069";

const LOW_SIGNAL_DBM = -27;
const LOS_SIGNAL_DBM = -35;

function signalLabel(rx: number | null): { text: string; tone: string } {
  if (rx === null) return { text: "No signal", tone: "text-slate-500" };
  if (rx <= LOS_SIGNAL_DBM) return { text: "Lost signal", tone: "text-rose-600" };
  if (rx < LOW_SIGNAL_DBM) return { text: "Weak", tone: "text-amber-600" };
  return { text: "Good", tone: "text-emerald-600" };
}

function formatPower(rx: number | null) {
  return rx === null ? "—" : `${rx.toFixed(1)} dBm`;
}

function formatDistance(meters: number | null) {
  if (meters === null) return "Not reported";
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatTransceiver(value: number | null) {
  return value === null ? "Not reported" : value.toFixed(3);
}

function relativeTime(value: string | null) {
  if (!value) return "never";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return "unknown";
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function onuStatusMeta(onu: OnuRow) {
  if (onu.status === "online") {
    return {
      label: "Online",
      dot: "bg-emerald-500",
      badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
    };
  }
  if (onu.status === "los") {
    return {
      label: "Lost signal",
      dot: "bg-rose-500",
      badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
    };
  }
  return {
    label: "Offline",
    dot: "bg-rose-400",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  };
}

function ponTileMeta(port: PonRow) {
  if (port.total === 0) {
    return { bar: "bg-slate-200 dark:bg-slate-800", tone: "", detail: "Empty" };
  }
  if (port.los > 0 || port.status === "offline") {
    return {
      bar: "bg-rose-500",
      tone: "border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/20",
      detail: port.los > 0 ? `${port.los} lost signal` : "All offline",
    };
  }
  if (port.offline > 0) {
    return {
      bar: "bg-amber-500",
      tone: "border-amber-200 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/10",
      detail: `${port.offline} offline`,
    };
  }
  return {
    bar: "bg-emerald-500",
    tone: "",
    detail: "Good",
  };
}

function FiberPathRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-xs last:border-b-0 dark:border-slate-800/70">
      <span className="shrink-0 text-slate-500 dark:text-slate-400">{label}</span>
      <span
        className={cn(
          "truncate text-right font-semibold text-slate-800 dark:text-slate-100",
          mono && "font-mono text-[11px]",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function Capability({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium",
        ok
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "bg-slate-100 text-slate-500 dark:bg-slate-900 dark:text-slate-400",
      )}
    >
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
      {label}
    </span>
  );
}

export function OltOnuManagerClient() {
  const [data, setData] = useState<OnuOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline" | "low">("all");
  const [selected, setSelected] = useState<OnuRow | null>(null);
  const inFlightRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch("/api/onu/overview", { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load OLT and ONU data.");
      setData(payload as OnuOverview);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load OLT and ONU data.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the selected modal in sync with the latest scan.
  useEffect(() => {
    if (!selected || !data) return;
    const updated = data.onus.find((onu) => onu.index === selected.index);
    if (updated && updated !== selected) setSelected(updated);
  }, [data, selected]);

  const linkedOnus = useMemo(
    () => (data ? data.onus.filter((onu) => onu.customerId) : []),
    [data],
  );
  const notLinked = useMemo(
    () => (data ? data.onus.filter((onu) => !onu.customerId) : []),
    [data],
  );

  const filteredOnus = useMemo(() => {
    if (!data) return [];
    const query = search.trim().toLowerCase();
    return data.onus.filter((onu) => {
      if (statusFilter === "online" && onu.status !== "online") return false;
      if (statusFilter === "offline" && onu.status !== "offline") return false;
      if (statusFilter === "low" && onu.signal !== "low" && onu.signal !== "los") return false;
      if (!query) return true;
      return [
        onu.serial,
        onu.pon,
        onu.onuId,
        onu.customerName,
        onu.accountNumber,
        ...onu.macAddresses,
        onu.pon && onu.onuId ? `${onu.pon}:${onu.onuId}` : null,
      ].some((value) => (value ?? "").toLowerCase().includes(query));
    });
  }, [data, search, statusFilter]);

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-24 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        <p className="text-xs font-medium">Reading OLT and ONUs...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-6 dark:border-rose-900 dark:bg-slate-950">
        <p className="text-sm font-medium text-rose-700 dark:text-rose-300">
          {error ?? "The OLT and ONU data could not be loaded."}
        </p>
        <Button variant="outline" className="mt-4" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" /> Try again
        </Button>
      </div>
    );
  }

  const { olt, counts, ponPorts, events, ponTransceivers } = data;
  const tabs: Array<{ key: TabKey; label: string; count?: number; warn?: boolean }> = [
    { key: "overview", label: "Overview" },
    { key: "onus", label: "ONUs", count: counts.total },
    { key: "olts", label: "OLTs", count: 1 },
    { key: "not_linked", label: "Not linked", count: notLinked.length, warn: notLinked.length > 0 },
    { key: "events", label: "Events", count: events.length, warn: events.length > 0 },
    { key: "tr069", label: "TR-069 setup" },
  ];

  return (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            OLT &amp; ONU Manager
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            All ONUs from your OLT and from TR-069, in one list. WiFi and PPPoE settings need TR-069.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-semibold shadow-sm",
              olt.status === "online"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300",
            )}
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                olt.status === "online" ? "bg-emerald-500" : "bg-rose-500",
              )}
            />
            {olt.status === "online"
              ? "OLT online"
              : olt.status === "offline"
                ? "OLT does not answer"
                : "OLT not configured"}
          </span>
          <Button
            variant="outline"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="h-9 text-xs font-semibold"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
            {refreshing ? "Reading..." : "Refresh"}
          </Button>
          <Link
            href="/admin/olt"
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            OLT readings
          </Link>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-950">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={cn(
              "inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition",
              tab === item.key
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900",
            )}
          >
            {item.label}
            {typeof item.count === "number" && item.count > 0 ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                  tab === item.key
                    ? "bg-white/20 text-white"
                    : item.warn
                      ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
                )}
              >
                {item.count}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {tab === "overview" ? (
        <div className="space-y-4">
          <OltCard
            data={data}
            lastRead={relativeTime(olt.lastSync)}
            onRead={() => void load(true)}
            reading={refreshing}
          />

          {/* Summary strip */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryTile label="ONUs online" value={`${counts.online} / ${counts.total}`} tone="emerald" />
            <SummaryTile label="ONUs offline" value={String(counts.offline + counts.los)} tone={counts.offline + counts.los > 0 ? "rose" : "slate"} />
            <SummaryTile label="Weak signal" value={String(counts.lowSignal)} tone={counts.lowSignal > 0 ? "amber" : "slate"} />
            <SummaryTile label="Not linked" value={String(notLinked.length)} tone={notLinked.length > 0 ? "amber" : "slate"} />
          </div>

          {/* Recent events preview */}
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center justify-between px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Recent ONU events</h2>
              {events.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setTab("events")}
                  className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                >
                  View all
                </button>
              ) : null}
            </div>
            <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
              {events.length === 0 ? (
                <p className="flex items-center gap-2 text-xs text-slate-500">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  No ONU alarms in the latest scan.
                </p>
              ) : (
                <div className="grid gap-2 md:grid-cols-2">
                  {events.slice(0, 4).map((event) => (
                    <div
                      key={event.id}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/40"
                    >
                      <AlertTriangle
                        className={cn(
                          "mt-0.5 h-4 w-4 shrink-0",
                          event.type === "low_signal" ? "text-amber-500" : "text-rose-500",
                        )}
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 dark:text-slate-100">{event.label}</p>
                        <p className="truncate text-[11px] text-slate-500">{event.target}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {/* ONUs */}
      {tab === "onus" ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 text-[11px] font-semibold dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { key: "all", label: `All (${data.onus.length})` },
                  { key: "online", label: `Online (${counts.online})` },
                  { key: "offline", label: `Offline (${counts.offline})` },
                  { key: "low", label: `Weak/LOS (${counts.lowSignal + counts.los})` },
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setStatusFilter(option.key)}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 transition",
                    statusFilter === option.key
                      ? "bg-white text-blue-700 shadow-sm dark:bg-slate-800 dark:text-blue-300"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search serial, customer, MAC..."
                className="h-9 w-64 rounded-xl border border-slate-200 bg-white pl-8 pr-2 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
            </div>
          </div>
          <div className="max-h-[560px] overflow-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-white dark:bg-slate-950">
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2.5">ONU</th>
                  <th className="px-3 py-2.5">PON / ONU</th>
                  <th className="px-3 py-2.5">Customer</th>
                  <th className="px-3 py-2.5 text-right">Signal</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredOnus.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      {data.onus.length === 0 ? "No ONUs found on the OLT." : "No ONUs match your filter."}
                    </td>
                  </tr>
                ) : (
                  filteredOnus.map((onu) => {
                    const meta = onuStatusMeta(onu);
                    const sig = signalLabel(onu.rxPowerDbm);
                    return (
                      <tr
                        key={onu.index}
                        onClick={() => setSelected(onu)}
                        className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/70 dark:border-slate-800/70 dark:hover:bg-slate-900/40"
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                            {onu.serial ?? "—"}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {onu.macAddresses[0] ?? "No MAC"}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                          {onu.pon && onu.onuId ? `PON ${onu.pon} / ${onu.onuId}` : "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {onu.customerName ? (
                            <>
                              <div className="font-medium text-slate-800 dark:text-slate-100">
                                {onu.customerName}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {onu.accountNumber ?? "—"}
                                {onu.planName ? ` · ${onu.planName}` : ""}
                              </div>
                            </>
                          ) : (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                              Not linked
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="tabular-nums text-slate-700 dark:text-slate-200">
                            {formatPower(onu.rxPowerDbm)}
                          </div>
                          <div className={cn("text-[10px] font-semibold", sig.tone)}>{sig.text}</div>
                        </td>
                        <td className="px-3 py-2.5">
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
                        <td className="px-4 py-2.5 text-right">
                          <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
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
            <span>Last read: {relativeTime(data.capturedAt)}</span>
          </div>
        </section>
      ) : null}

      {/* OLTs */}
      {tab === "olts" ? (
        <div className="space-y-4">
          <OltCard
            data={data}
            lastRead={relativeTime(olt.lastSync)}
            onRead={() => void load(true)}
            reading={refreshing}
          />
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">PON optical module</h2>
              <span className="text-[11px] text-slate-500">
                Same values as the OLT web page: PON port transceiver readings.
              </span>
            </div>
            <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead>
                  <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-2.5">Port ID</th>
                    <th className="px-3 py-2.5 text-right">Temperature (°C)</th>
                    <th className="px-3 py-2.5 text-right">Voltage (V)</th>
                    <th className="px-3 py-2.5 text-right">Bias Current (mA)</th>
                    <th className="px-5 py-2.5 text-right">Transmit Power (dBm)</th>
                  </tr>
                </thead>
                <tbody>
                  {ponTransceivers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                        {data.ponTransceiversError
                          ? `The OLT did not return PON optical readings: ${data.ponTransceiversError}`
                          : "The OLT did not return PON optical readings."}
                      </td>
                    </tr>
                  ) : (
                    ponTransceivers.map((item) => (
                      <tr key={item.pon} className="border-t border-slate-100 dark:border-slate-800/70">
                        <td className="px-5 py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                          GPON0/{item.pon}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatTransceiver(item.temperatureC)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatTransceiver(item.voltageV)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatTransceiver(item.biasMa)}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatTransceiver(item.txPowerDbm)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
            <div className="px-5 py-3.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">PON port readings</h2>
            </div>
            <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead>
                  <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-2.5">PON</th>
                    <th className="px-3 py-2.5 text-right">Online</th>
                    <th className="px-3 py-2.5 text-right">Offline</th>
                    <th className="px-3 py-2.5 text-right">Lost signal</th>
                    <th className="px-3 py-2.5 text-right">Avg Rx</th>
                    <th className="px-5 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {ponPorts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                        No PON port readings yet.
                      </td>
                    </tr>
                  ) : (
                    ponPorts.map((port) => (
                      <tr key={port.pon} className="border-t border-slate-100 dark:border-slate-800/70">
                        <td className="px-5 py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                          PON {port.pon}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                          {port.online}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {port.offline}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">
                          {port.los}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatPower(port.avgRxDbm)}
                        </td>
                        <td className="px-5 py-2.5">
                          <span
                            className={cn(
                              "text-[11px] font-semibold",
                              port.status === "online"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : port.status === "offline"
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-amber-600 dark:text-amber-400",
                            )}
                          >
                            {port.status === "online"
                              ? "Good"
                              : port.status === "offline"
                                ? "Offline"
                                : "Weak"}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-950">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">OLT details</h2>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              <FiberPathRow label="Name" value={olt.name} />
              <FiberPathRow label="Management IP" value={olt.ip ?? "—"} mono />
              <FiberPathRow
                label="Data source"
                value={
                  olt.source === "bridge"
                    ? "OLT bridge"
                    : olt.source === "snmp"
                      ? "Server SNMP"
                      : "Not available"
                }
              />
              <FiberPathRow label="Last read" value={olt.lastSync ? new Date(olt.lastSync).toLocaleString() : "—"} />
              <FiberPathRow label="PON ports" value={String(olt.ponPorts)} />
              <FiberPathRow label="Registered ONUs" value={String(olt.registeredOnus)} />
              <FiberPathRow label="Online ONUs" value={String(olt.onlineOnus)} />
              <FiberPathRow
                label="Connection error"
                value={olt.error ?? "None"}
              />
            </dl>
          </section>
        </div>
      ) : null}

      {/* NOT LINKED */}
      {tab === "not_linked" ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
          <div className="px-5 py-3.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              ONUs not linked to a customer
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              These ONUs are registered on the OLT but have no customer serial or PPPoE MAC match.
              Link them on the OLT readings page.
            </p>
          </div>
          <div className="max-h-[520px] overflow-auto border-t border-slate-100 dark:border-slate-800">
            {notLinked.length === 0 ? (
              <p className="px-5 py-10 text-center text-xs text-slate-500">
                Every ONU is linked to a customer.
              </p>
            ) : (
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead className="sticky top-0 bg-white dark:bg-slate-950">
                  <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-2.5">Serial</th>
                    <th className="px-3 py-2.5">PON / ONU</th>
                    <th className="px-3 py-2.5">MAC</th>
                    <th className="px-3 py-2.5 text-right">Signal</th>
                    <th className="px-5 py-2.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {notLinked.map((onu) => (
                    <tr
                      key={onu.index}
                      onClick={() => setSelected(onu)}
                      className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/70 dark:border-slate-800/70 dark:hover:bg-slate-900/40"
                    >
                      <td className="px-5 py-2.5 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                        {onu.serial ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-slate-700 dark:text-slate-200">
                        {onu.pon && onu.onuId ? `PON ${onu.pon} / ${onu.onuId}` : "—"}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                        {onu.macAddresses[0] ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                        {formatPower(onu.rxPowerDbm)}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="border-t border-slate-100 px-5 py-3 dark:border-slate-800">
            <Link
              href="/admin/olt"
              className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              Open OLT readings and assign serials
            </Link>
          </div>
        </section>
      ) : null}

      {/* EVENTS */}
      {tab === "events" ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
          <div className="px-5 py-3.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Recent ONU events</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Events come from the latest live OLT scan. Timestamps show when the scan ran.
            </p>
          </div>
          <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            {events.length === 0 ? (
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                No ONU alarms in the latest scan.
              </p>
            ) : (
              <div className="grid gap-2.5 md:grid-cols-2">
                {events.map((event) => (
                  <div
                    key={event.id}
                    className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-900/40"
                  >
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        event.type === "low_signal"
                          ? "bg-amber-100 text-amber-600 dark:bg-amber-500/10"
                          : "bg-rose-100 text-rose-600 dark:bg-rose-500/10",
                      )}
                    >
                      {event.type === "low_signal" ? (
                        <Signal className="h-4 w-4" />
                      ) : (
                        <WifiOff className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {event.label}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">{event.target}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {new Date(event.timestamp).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* TR-069 SETUP */}
      {tab === "tr069" ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
              <Radio className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">TR-069 setup</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                The OLT shows ONU status and optical signal. WiFi, PPPoE and remote reboot need
                TR-069 through GenieACS. Not every ONU supports TR-069. ACS compatibility is tracked
                separately from GPON registration.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href="/admin/acs"
                  className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-700"
                >
                  Open GenieACS / TR-069 <ChevronRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {selected ? <OnuDetailModal onu={selected} data={data} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "emerald" | "rose" | "amber" | "slate";
}) {
  const toneClass =
    tone === "emerald"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "rose"
        ? "text-rose-600 dark:text-rose-400"
        : tone === "amber"
          ? "text-amber-600 dark:text-amber-400"
          : "text-slate-800 dark:text-slate-100";
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-950">
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p className={cn("mt-1 text-xl font-bold tabular-nums", toneClass)}>{value}</p>
    </div>
  );
}

function OltCard({
  data,
  lastRead,
  onRead,
  reading,
}: {
  data: OnuOverview;
  lastRead: string;
  onRead: () => void;
  reading: boolean;
}) {
  const { olt, counts, ponPorts } = data;
  const canSignal = counts.total > 0;
  const canDistance = data.onus.some((onu) => onu.distanceM !== null);
  const canRouter = data.onus.some((onu) => onu.macAddresses.length > 0);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
            <Network className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{olt.name}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              VSOL V1600GS-F (GPON){olt.ip ? `, ${olt.ip}` : ""}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {olt.registeredOnus > 0
                ? `${olt.onlineOnus} of ${olt.registeredOnus} ONUs online, read ${lastRead}`
                : olt.status === "online"
                  ? `No ONUs reported, read ${lastRead}`
                  : olt.error ?? "OLT not reachable"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRead}
            disabled={reading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", reading && "animate-spin")} />
            {reading ? "Reading..." : "Read now"}
          </button>
          <Link
            href="/admin/olt"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            Edit / map
          </Link>
        </div>
      </div>

      <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {ponPorts.length === 0 ? (
          <div className="rounded-xl border border-slate-200/80 px-3.5 py-3 text-xs text-slate-500 dark:border-slate-800">
            No PON port data in the latest scan.
          </div>
        ) : (
          ponPorts.map((port) => {
            const meta = ponTileMeta(port);
            const pct = port.total > 0 ? Math.round((port.online / port.total) * 100) : 0;
            return (
              <div
                key={port.pon}
                className={cn(
                  "rounded-xl border border-slate-200/80 px-3.5 py-3 dark:border-slate-800",
                  meta.tone,
                )}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800 dark:text-slate-100">PON {port.pon}</span>
                  <span className="tabular-nums text-slate-500">
                    {port.online}/{port.total}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className={cn("h-full rounded-full", meta.bar)}
                    style={{ width: `${port.total > 0 ? pct : 0}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] font-medium text-slate-500">{meta.detail}</p>
              </div>
            );
          })
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3.5 text-[11px] text-slate-500 dark:border-slate-800">
        <span className="mr-1">This OLT gives:</span>
        <Capability ok label="Online status" />
        <Capability ok={canSignal} label="Signal" />
        <Capability ok={canDistance} label="Distance" />
        <Capability ok={canRouter} label="Router behind the ONU" />
      </div>
    </section>
  );
}

function OnuDetailModal({
  onu,
  data,
  onClose,
}: {
  onu: OnuRow;
  data: OnuOverview;
  onClose: () => void;
}) {
  const meta = onuStatusMeta(onu);
  const sig = signalLabel(onu.rxPowerDbm);
  const routerMac = onu.macAddresses[0] ?? null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onu-detail-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl dark:bg-slate-950">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15">
              <Wifi className="h-5 w-5" />
            </span>
            <div>
              <h2 id="onu-detail-title" className="text-base font-bold">
                {onu.customerName ?? "Unlinked ONU"}
              </h2>
              <p className="text-xs text-blue-100">
                {meta.label}
                {onu.serial ? ` · ${onu.serial}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ONU details"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          {/* Customer card */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {onu.customerName ?? "No customer linked"}
              </p>
              <p className="truncate text-xs text-slate-500">
                {onu.customerName
                  ? `${onu.accountNumber ?? "—"}${onu.planName ? ` · ${onu.planName}` : ""}, linked by ${
                      onu.mappingMethod === "pppoe_mac" ? "the router PPPoE MAC" : "saved ONU mapping"
                    }.`
                  : "Use the OLT readings page to link this ONU to a customer."}
              </p>
            </div>
            {onu.customerId ? (
              <Link
                href={`/admin/customers?search=${encodeURIComponent(onu.customerName ?? "")}`}
                className="inline-flex h-8 shrink-0 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                View
              </Link>
            ) : (
              <Link
                href="/admin/olt"
                className="inline-flex h-8 shrink-0 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Link ONU
              </Link>
            )}
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            {/* Fiber path */}
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <Router className="h-4 w-4 text-blue-500" />
                Fiber path
              </h3>
              <div className="mt-2">
                <FiberPathRow label="OLT" value={data.olt.name} />
                <FiberPathRow
                  label="Port"
                  value={
                    onu.pon && onu.onuId ? `PON ${onu.pon} / ONU ${onu.onuId}` : "—"
                  }
                />
                <FiberPathRow
                  label="NAP / FDB"
                  value={
                    onu.napFdb
                      ? onu.napDetail
                        ? `${onu.napFdb} · ${onu.napDetail}`
                        : onu.napFdb
                      : "Not mapped"
                  }
                />
                <FiberPathRow
                  label="Distance"
                  value={formatDistance(onu.distanceM)}
                />
                <FiberPathRow label="ONU serial" value={onu.serial ?? "—"} mono />
                <FiberPathRow
                  label="Router behind it"
                  value={routerMac ?? "Not seen"}
                  mono={Boolean(routerMac)}
                />
                <FiberPathRow
                  label="Tx power"
                  value={onu.txPowerDbm === null ? "—" : `${onu.txPowerDbm.toFixed(1)} dBm`}
                />
              </div>
            </div>

            {/* Signal */}
            <div>
              <h3 className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                <Signal className="h-4 w-4 text-emerald-500" />
                Signal
                <span
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-semibold",
                    onu.signal === "ok"
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                      : onu.signal === "low"
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
                        : "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
                  )}
                >
                  {formatPower(onu.rxPowerDbm)}, {sig.text}
                </span>
              </h3>

              <div className="mt-3 rounded-xl border border-slate-200 px-4 py-4 dark:border-slate-800">
                <div className="flex h-24 items-center justify-center">
                  {onu.rxPowerDbm === null ? (
                    <p className="text-xs text-slate-500">No optical reading from the OLT.</p>
                  ) : (
                    <SignalGauge rx={onu.rxPowerDbm} />
                  )}
                </div>
                <div className="mt-3 border-t border-dashed border-slate-200 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800">
                  <p>Latest reading: {formatPower(onu.rxPowerDbm)}.</p>
                  <p className="mt-1">
                    Weak below {LOW_SIGNAL_DBM} dBm. Lost signal at {LOS_SIGNAL_DBM} dBm or lower.
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                The OLT reports the current signal on each scan. Signal history is not stored yet.
              </p>
            </div>
          </div>

          {/* TR-069 note */}
          <div className="rounded-xl border border-slate-200 px-4 py-3 dark:border-slate-800">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
              WiFi, PPPoE and reboot are not available here
            </p>
            <p className="mt-1 text-xs text-slate-500">
              This page uses the OLT. The OLT shows status and signal, but only TR-069 can change
              device settings. Set up GenieACS to manage WiFi, PPPoE and reboot on compatible ONUs.
            </p>
            <Link
              href="/admin/acs"
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              Open GenieACS / TR-069 <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function SignalGauge({ rx }: { rx: number }) {
  // Show the current reading against the weak and lost-signal limits.
  const min = -40;
  const max = -10;
  const clamped = Math.max(min, Math.min(max, rx));
  const pct = ((clamped - min) / (max - min)) * 100;
  const weakPct = ((LOW_SIGNAL_DBM - min) / (max - min)) * 100;
  const color = rx <= LOS_SIGNAL_DBM ? "#f43f5e" : rx < LOW_SIGNAL_DBM ? "#f59e0b" : "#10b981";

  return (
    <div className="w-full">
      <div className="relative h-3 w-full rounded-full bg-gradient-to-r from-rose-100 via-amber-100 to-emerald-100 dark:from-rose-950 dark:via-amber-950 dark:to-emerald-950">
        <div
          className="absolute top-0 h-3 w-0.5 bg-rose-400/70"
          style={{ left: `${weakPct}%` }}
          title={`Weak limit ${LOW_SIGNAL_DBM} dBm`}
        />
        <span
          className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[10px] tabular-nums text-slate-400">
        <span>{min} dBm</span>
        <span>{LOW_SIGNAL_DBM} dBm weak</span>
        <span>{max} dBm</span>
      </div>
    </div>
  );
}
