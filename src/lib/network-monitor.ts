import { createSupabaseServerClient } from "./supabase";
import {
  getActivePPPoESessions,
  getInterfaceStats,
  getRouterIdentity,
  getSystemResource,
  MikrotikError,
  type InterfaceStats,
} from "./mikrotik";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  readVsolOltBridgeSnapshot,
  readVsolOltSnapshot,
  testVsolOltConnection,
  normalizeSerial,
} from "./vsol-olt";

const LOW_SIGNAL_DBM = -27;
const LOS_SIGNAL_DBM = -35;

type TrafficInterface = {
  name: string;
  type: string;
  running: boolean;
  rxBytes: number;
  txBytes: number;
  rxMbps: number | null;
  txMbps: number | null;
};

export type MonitoringSnapshot = {
  capturedAt: string;
  router: {
    status: "online" | "offline";
    identity: { name?: string };
    resource: Record<string, string | undefined>;
    activePppoe: number;
    traffic: {
      rxBytes: number;
      txBytes: number;
      rxMbps: number | null;
      txMbps: number | null;
      interfaces: TrafficInterface[];
    };
  };
  olt: {
    status: "online" | "offline" | "not_configured";
    source: "bridge" | "snmp" | null;
    onus: Array<{
      index: string;
      serial: string | null;
      macAddress: string | null;
      pon: string | null;
      onuId: string | null;
      rxPowerDbm: number | null;
      txPowerDbm: number | null;
      distanceM: number | null;
    }>;
    macLocationsError: string | null;
  };
};

let previousTrafficSample:
  | { timestamp: number; interfaces: Map<string, { rx: number; tx: number }> }
  | null = null;

function getTrafficSample(ifaces: InterfaceStats[], nowMs: number) {
  const current = new Map<string, { rx: number; tx: number }>();
  const running = ifaces.filter((iface) => iface.running === "true" && iface.disabled !== "true");
  for (const iface of running) {
    current.set(iface.name, {
      rx: Number(iface["rx-byte"] ?? 0),
      tx: Number(iface["tx-byte"] ?? 0),
    });
  }

  const previous = previousTrafficSample;
  const dtSec = previous ? (nowMs - previous.timestamp) / 1000 : 0;
  const interfaces: TrafficInterface[] = running.map((iface) => {
    const nowCounters = current.get(iface.name)!;
    const prevCounters = previous?.interfaces.get(iface.name);
    let rxMbps: number | null = null;
    let txMbps: number | null = null;
    if (prevCounters && dtSec > 0) {
      rxMbps = Math.max(0, Math.round((((nowCounters.rx - prevCounters.rx) * 8) / dtSec / 1_000_000) * 100) / 100);
      txMbps = Math.max(0, Math.round((((nowCounters.tx - prevCounters.tx) * 8) / dtSec / 1_000_000) * 100) / 100);
    }
    return {
      name: iface.name,
      type: iface.type,
      running: true,
      rxBytes: nowCounters.rx,
      txBytes: nowCounters.tx,
      rxMbps,
      txMbps,
    };
  });

  previousTrafficSample = { timestamp: nowMs, interfaces: current };

  const pppoeLike = (name: string) => name.startsWith("<pppoe-") || name.startsWith("pppoe-");
  const physical = interfaces.filter((iface) => !pppoeLike(iface.name));
  const rxBytes = physical.reduce((total, iface) => total + iface.rxBytes, 0);
  const txBytes = physical.reduce((total, iface) => total + iface.txBytes, 0);
  const rxRates = physical.map((iface) => iface.rxMbps).filter((v): v is number => v !== null);
  const txRates = physical.map((iface) => iface.txMbps).filter((v): v is number => v !== null);

  return {
    rxBytes,
    txBytes,
    rxMbps: rxRates.length ? Math.round(rxRates.reduce((a, b) => a + b, 0) * 100) / 100 : null,
    txMbps: txRates.length ? Math.round(txRates.reduce((a, b) => a + b, 0) * 100) / 100 : null,
    interfaces,
  };
}

export async function collectMonitoringSnapshot(): Promise<MonitoringSnapshot> {
  const nowMs = Date.now();
  const capturedAt = new Date(nowMs).toISOString();
  let routerStatus: "online" | "offline" = "offline";
  let identity: { name?: string } = {};
  let resource: Record<string, string | undefined> = {};
  let activePppoe = 0;
  let traffic: MonitoringSnapshot["router"]["traffic"] = {
    rxBytes: 0,
    txBytes: 0,
    rxMbps: null,
    txMbps: null,
    interfaces: [],
  };

  try {
    const [routerIdentity, routerResource, sessions, interfaces] = await Promise.all([
      getRouterIdentity(),
      getSystemResource(),
      getActivePPPoESessions(),
      getInterfaceStats().catch(() => [] as InterfaceStats[]),
    ]);
    identity = routerIdentity;
    resource = routerResource;
    activePppoe = sessions.length;
    traffic = getTrafficSample(interfaces, nowMs);
    routerStatus = "online";
  } catch (error) {
    if (!(error instanceof MikrotikError)) {
      console.error("[Network Monitor] MikroTik collection failed:", error);
    }
  }

  let oltStatus: "online" | "offline" | "not_configured" = "not_configured";
  let oltSource: "bridge" | "snmp" | null = null;
  let onus: MonitoringSnapshot["olt"]["onus"] = [];
  let macLocationsError: string | null = null;

  let bridgeConfigured = false;
  try {
    bridgeConfigured = Boolean(getVsolOltBridgeConfig());
  } catch (error) {
    macLocationsError = error instanceof Error ? error.message : String(error);
  }

  const directConfigured = Boolean(
    process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY,
  );
  const oltConfigured = bridgeConfigured || directConfigured;

  if (oltConfigured) {
    try {
      let snapshot;
      if (bridgeConfigured) {
        snapshot = await readVsolOltBridgeSnapshot();
        oltSource = "bridge";
      } else {
        const config = getVsolOltConfig();
        await testVsolOltConnection(config);
        snapshot = await readVsolOltSnapshot(config);
        oltSource = "snmp";
      }
      oltStatus = "online";
      onus = snapshot.onus.map((onu) => ({
        index: onu.index,
        serial: onu.serial,
        macAddress: null,
        pon: onu.pon,
        onuId: onu.onuId,
        rxPowerDbm: onu.rxPowerDbm,
        txPowerDbm: onu.txPowerDbm,
        distanceM: onu.distanceM,
      }));
      macLocationsError = snapshot.macLocationsError;
    } catch (error) {
      oltStatus = "offline";
      macLocationsError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    capturedAt,
    router: { status: routerStatus, identity, resource, activePppoe, traffic },
    olt: { status: oltStatus, source: oltSource, onus, macLocationsError },
  };
}

async function syncAlert(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  deviceId: string,
  alertType: string,
  active: boolean,
  severity: "info" | "warning" | "critical",
  description: string,
) {
  try {
    const { data: existing } = await supabase
      .from("network_alerts")
      .select("id")
      .eq("device_id", deviceId)
      .eq("alert_type", alertType)
      .in("status", ["open", "acknowledged"])
      .limit(1);

    if (active) {
      if (existing && existing.length > 0) {
        await supabase
          .from("network_alerts")
          .update({ severity, description })
          .eq("id", existing[0].id);
      } else {
        await supabase.from("network_alerts").insert({
          device_id: deviceId,
          alert_type: alertType,
          severity,
          description,
          status: "open",
        });
      }
    } else if (existing && existing.length > 0) {
      await supabase
        .from("network_alerts")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("id", existing[0].id);
    }
  } catch (error) {
    console.warn(`[Network Monitor] Alert sync skipped (${alertType}):`, error);
  }
}

async function safeInsert(
  label: string,
  operation: PromiseLike<{ error: { message?: string; code?: string } | null }>,
) {
  try {
    const { error } = await operation;
    if (error && error.code !== "42P01") {
      console.warn(`[Network Monitor] ${label} insert failed:`, error.message ?? error);
    }
  } catch (error) {
    console.warn(`[Network Monitor] ${label} insert threw:`, error);
  }
}

export async function persistMonitoringSnapshot(snapshot: MonitoringSnapshot) {
  const supabase = createSupabaseServerClient();
  const now = snapshot.capturedAt;

  const { data: routerDevice, error: routerError } = await supabase
    .from("network_devices")
    .upsert(
      {
        device_name: snapshot.router.identity.name ?? "MikroTik Router",
        device_type: "mikrotik",
        management_ip: process.env.MIKROTIK_HOST ?? null,
        connection_status: snapshot.router.status,
        last_seen: snapshot.router.status === "online" ? now : null,
        updated_at: now,
      },
      { onConflict: "device_type,device_name" },
    )
    .select("id")
    .single();

  if (routerError) throw new Error(`Failed to persist router device: ${routerError.message}`);

  const cpuLoad = Number(snapshot.router.resource["cpu-load"] ?? 0);
  const freeMemory = Number(snapshot.router.resource["free-memory"] ?? 0);
  const totalMemory = Number(snapshot.router.resource["total-memory"] ?? 0);
  const memoryUsedPct = totalMemory > 0 ? Math.round(((totalMemory - freeMemory) / totalMemory) * 100) : 0;

  const routerMetrics = [
    ["cpu_load", cpuLoad, "percent"],
    ["free_memory", freeMemory, "bytes"],
    ["total_memory", totalMemory, "bytes"],
    ["active_pppoe", snapshot.router.activePppoe, "sessions"],
  ];

  if (snapshot.router.status === "online") {
    const { error } = await supabase.from("network_metrics").insert(
      routerMetrics.map(([metric_type, metric_value, unit]) => ({
        device_id: routerDevice.id,
        metric_type,
        metric_value: Number(metric_value),
        unit,
        recorded_at: now,
      })),
    );
    if (error) throw new Error(`Failed to persist router metrics: ${error.message}`);

    await safeInsert(
      "router_monitoring_logs",
      supabase.from("router_monitoring_logs").insert({
        device_id: routerDevice.id,
        cpu_load: cpuLoad,
        memory_used_pct: memoryUsedPct,
        active_pppoe: snapshot.router.activePppoe,
        uptime: snapshot.router.resource.uptime ?? null,
        version: snapshot.router.resource.version ?? null,
        recorded_at: now,
      }),
    );

    await safeInsert(
      "bandwidth_logs",
      supabase.from("bandwidth_logs").insert({
        device_id: routerDevice.id,
        interface_name: "total",
        rx_bytes: snapshot.router.traffic.rxBytes,
        tx_bytes: snapshot.router.traffic.txBytes,
        rx_mbps: snapshot.router.traffic.rxMbps,
        tx_mbps: snapshot.router.traffic.txMbps,
        recorded_at: now,
      }),
    );
  }

  await syncAlert(
    supabase,
    routerDevice.id,
    "router_offline",
    snapshot.router.status !== "online",
    "critical",
    "MikroTik router is offline. The monitoring worker could not reach it.",
  );
  await syncAlert(
    supabase,
    routerDevice.id,
    "high_cpu",
    snapshot.router.status === "online" && cpuLoad >= 80,
    cpuLoad >= 95 ? "critical" : "warning",
    `Router CPU utilization is ${cpuLoad}%.`,
  );
  await syncAlert(
    supabase,
    routerDevice.id,
    "high_memory",
    snapshot.router.status === "online" && memoryUsedPct >= 85,
    memoryUsedPct >= 95 ? "critical" : "warning",
    `Router memory utilization is ${memoryUsedPct}%.`,
  );

  await upsertMonitoringLog(
    supabase,
    "network-monitor",
    routerDevice.id,
    snapshot.router.status === "online" ? "router_sync" : "router_unavailable",
    snapshot.router.status === "online"
      ? `MikroTik telemetry collected via ${snapshot.router.identity.name ?? "router"} API.`
      : "MikroTik could not be reached; no offline values were fabricated.",
    snapshot.router.status === "online" ? "ok" : "warning",
  );

  await safeInsert(
    "system_health_logs",
    supabase.from("system_health_logs").insert({
      component: "mikrotik",
      status:
        snapshot.router.status !== "online"
          ? "critical"
          : cpuLoad >= 80 || memoryUsedPct >= 85
            ? "warning"
            : "healthy",
      detail:
        snapshot.router.status === "online"
          ? `CPU ${cpuLoad}% · RAM ${memoryUsedPct}%`
          : "Router offline",
      recorded_at: now,
    }),
  );

  if (snapshot.olt.status !== "not_configured" || process.env.VSOL_OLT_HOST || process.env.VSOL_OLT_SNMP_COMMUNITY) {
    const { data: oltDevice, error: oltError } = await supabase
      .from("network_devices")
      .upsert(
        {
          device_name: "VSOL OLT",
          device_type: "olt",
          management_ip: process.env.VSOL_OLT_HOST ?? null,
          connection_status: snapshot.olt.status === "online" ? "online" : "offline",
          last_seen: snapshot.olt.status === "online" ? now : null,
          updated_at: now,
        },
        { onConflict: "device_type,device_name" },
      )
      .select("id")
      .single();

    if (oltError) throw new Error(`Failed to persist OLT device: ${oltError.message}`);

    if (snapshot.olt.status === "online") {
      for (const onu of snapshot.olt.onus) {
        const serial = onu.serial ? normalizeSerial(onu.serial) : null;
        const baseRow = {
          olt_device_id: oltDevice.id,
          serial_number: serial,
          mac_address: onu.macAddress,
          pon_index: onu.pon,
          onu_index: onu.onuId,
          status: "unknown",
          rx_power: onu.rxPowerDbm,
          tx_power: onu.txPowerDbm,
          last_seen: now,
          updated_at: now,
        };
        const upsertOptions = {
          onConflict: "olt_device_id,pon_index,onu_index",
          ignoreDuplicates: false,
        } as const;
        let { error } = await supabase
          .from("olt_onus")
          .upsert({ ...baseRow, distance_m: onu.distanceM }, upsertOptions);
        // distance_m comes from migration 001; keep syncing without it until
        // the migration is applied.
        if (error && (error.code === "42703" || error.code === "PGRST204")) {
          ({ error } = await supabase.from("olt_onus").upsert(baseRow, upsertOptions));
        }
        if (error) throw new Error(`Failed to persist ONU ${onu.index}: ${error.message}`);
      }

      const { error: metricsError } = await supabase.from("network_metrics").insert([
        {
          device_id: oltDevice.id,
          metric_type: "registered_onu",
          metric_value: snapshot.olt.onus.length,
          unit: "devices",
          recorded_at: now,
        },
      ]);
      if (metricsError) throw new Error(`Failed to persist OLT metrics: ${metricsError.message}`);

      const badLight = snapshot.olt.onus.filter(
        (onu) => onu.rxPowerDbm !== null && onu.rxPowerDbm <= LOS_SIGNAL_DBM,
      );
      const lowLight = snapshot.olt.onus.filter(
        (onu) =>
          onu.rxPowerDbm !== null &&
          onu.rxPowerDbm > LOS_SIGNAL_DBM &&
          onu.rxPowerDbm < LOW_SIGNAL_DBM,
      );
      await syncAlert(
        supabase,
        oltDevice.id,
        "onu_los",
        badLight.length > 0,
        "critical",
        `${badLight.length} ONU(s) have loss of signal or very low optical power.`,
      );
      await syncAlert(
        supabase,
        oltDevice.id,
        "low_optical_signal",
        lowLight.length > 0,
        "warning",
        `${lowLight.length} ONU(s) have low optical signal (below ${LOW_SIGNAL_DBM} dBm).`,
      );
    } else {
      await syncAlert(
        supabase,
        oltDevice.id,
        "onu_los",
        false,
        "critical",
        "OLT is offline.",
      );
      await syncAlert(
        supabase,
        oltDevice.id,
        "low_optical_signal",
        false,
        "warning",
        "OLT is offline.",
      );
    }

    await syncAlert(
      supabase,
      oltDevice.id,
      "olt_offline",
      snapshot.olt.status !== "online",
      "critical",
      snapshot.olt.macLocationsError ?? "VSOL OLT connection failed.",
    );

    await upsertMonitoringLog(
      supabase,
      "network-monitor",
      oltDevice.id,
      snapshot.olt.status === "online" ? "olt_sync" : "olt_unavailable",
      snapshot.olt.macLocationsError ??
        (snapshot.olt.status === "online"
          ? `OLT telemetry collected via ${snapshot.olt.source === "bridge" ? "InstaBox bridge" : "SNMP"}.`
          : "OLT is offline."),
      snapshot.olt.status === "online" ? "ok" : "warning",
    );

    await safeInsert(
      "system_health_logs",
      supabase.from("system_health_logs").insert({
        component: "olt",
        status: snapshot.olt.status === "online" ? "healthy" : "critical",
        detail:
          snapshot.olt.status === "online"
            ? `Online via ${snapshot.olt.source === "bridge" ? "bridge" : "SNMP"}`
            : snapshot.olt.macLocationsError ?? "OLT offline",
        recorded_at: now,
      }),
    );
  }

  return { routerDeviceId: routerDevice.id };
}

async function upsertMonitoringLog(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  workerName: string,
  deviceId: string,
  eventType: string,
  message: string,
  status: "ok" | "warning" | "error",
) {
  try {
    await supabase.from("monitoring_logs").insert({
      worker_name: workerName,
      device_id: deviceId,
      event_type: eventType,
      message,
      status,
    });
  } catch (error) {
    console.warn("[Network Monitor] monitoring_logs insert failed:", error);
  }
}
