import { createSupabaseServerClient } from "./supabase";
import {
  getActivePPPoESessions,
  getInterfaceStats,
  getRouterIdentity,
  getSystemResource,
  MikrotikError,
} from "./mikrotik";
import {
  getVsolOltConfig,
  readVsolOltSnapshot,
  testVsolOltConnection,
  normalizeSerial,
} from "./vsol-olt";

export type MonitoringSnapshot = {
  capturedAt: string;
  router: {
    status: "online" | "offline";
    identity: { name?: string };
    resource: Record<string, string | undefined>;
    activePppoe: number;
  };
  olt: {
    status: "online" | "offline" | "not_configured";
    onus: Array<{
      index: string;
      serial: string | null;
      macAddress: string | null;
      pon: string | null;
      onuId: string | null;
      rxPowerDbm: number | null;
      txPowerDbm: number | null;
    }>;
    macLocationsError: string | null;
  };
};

export async function collectMonitoringSnapshot(): Promise<MonitoringSnapshot> {
  const capturedAt = new Date().toISOString();
  let routerStatus: "online" | "offline" = "offline";
  let identity: { name?: string } = {};
  let resource: Record<string, string | undefined> = {};
  let activePppoe = 0;

  try {
    const [routerIdentity, routerResource, sessions] = await Promise.all([
      getRouterIdentity(),
      getSystemResource(),
      getActivePPPoESessions(),
    ]);
    identity = routerIdentity;
    resource = routerResource;
    activePppoe = sessions.length;
    routerStatus = "online";
  } catch (error) {
    if (!(error instanceof MikrotikError)) {
      console.error("[Network Monitor] MikroTik collection failed:", error);
    }
  }

  let oltStatus: "online" | "offline" | "not_configured" = "not_configured";
  let onus: MonitoringSnapshot["olt"]["onus"] = [];
  let macLocationsError: string | null = null;

  if (process.env.VSOL_OLT_HOST && process.env.VSOL_OLT_SNMP_COMMUNITY) {
    try {
      const config = getVsolOltConfig();
      await testVsolOltConnection(config);
      const snapshot = await readVsolOltSnapshot(config);
      oltStatus = "online";
      onus = snapshot.onus.map((onu) => ({
        index: onu.index,
        serial: onu.serial,
        macAddress: null,
        pon: onu.pon,
        onuId: onu.onuId,
        rxPowerDbm: onu.rxPowerDbm,
        txPowerDbm: onu.txPowerDbm,
      }));
      macLocationsError = snapshot.macLocationsError;
    } catch (error) {
      oltStatus = "offline";
      macLocationsError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    capturedAt,
    router: { status: routerStatus, identity, resource, activePppoe },
    olt: { status: oltStatus, onus, macLocationsError },
  };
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

  const routerMetrics = [
    ["cpu_load", Number(snapshot.router.resource["cpu-load"] ?? 0), "percent"],
    ["free_memory", Number(snapshot.router.resource["free-memory"] ?? 0), "bytes"],
    ["total_memory", Number(snapshot.router.resource["total-memory"] ?? 0), "bytes"],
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
  }

  await upsertMonitoringLog(
    supabase,
    "network-monitor",
    routerDevice.id,
    snapshot.router.status === "online" ? "router_sync" : "router_unavailable",
    snapshot.router.status === "online"
      ? "MikroTik telemetry collected successfully."
      : "MikroTik could not be reached; no offline values were fabricated.",
    snapshot.router.status === "online" ? "ok" : "warning",
  );

  if (process.env.VSOL_OLT_HOST || process.env.VSOL_OLT_SNMP_COMMUNITY) {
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
        const { error } = await supabase
          .from("olt_onus")
          .upsert(
            {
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
            },
            { onConflict: "olt_device_id,pon_index,onu_index", ignoreDuplicates: false },
          );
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
    }

    await upsertMonitoringLog(
      supabase,
      "network-monitor",
      oltDevice.id,
      snapshot.olt.status === "online" ? "olt_sync" : "olt_unavailable",
      snapshot.olt.macLocationsError ??
        (snapshot.olt.status === "online"
          ? "OLT SNMP telemetry collected successfully."
          : "OLT is not configured."),
      snapshot.olt.status === "online" ? "ok" : "warning",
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
  await supabase.from("monitoring_logs").insert({
    worker_name: workerName,
    device_id: deviceId,
    event_type: eventType,
    message,
    status,
  });
}
