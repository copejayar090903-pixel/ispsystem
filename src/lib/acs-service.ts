import { isMissingColumnError, isMissingTableError } from "./fiber-types";
import { createSupabaseServerClient } from "./supabase";
import { writeLog } from "./activity-log";
import {
  determineCompatibility,
  determineConnectionStatus,
  discoverDevice,
  extractParameters,
  GenieacsError,
  getAcsAdapterInfo,
  getAcsInformUrl,
  getGenieacsConfig,
  getLiveDeviceDocument,
  listAcsDeviceDocuments,
  redactParameters,
  selectVendorProfile,
  submitAcsTask,
} from "./genieacs";
import {
  ACS_MIGRATION_HINT,
  type AcsActionRecord,
  type AcsCounts,
  type AcsDataModel,
  type AcsDeviceDetail,
  type AcsDeviceListItem,
  type AcsDeviceListResponse,
  type AcsDeviceRecord,
  type AcsDiscoveredInfo,
  type AcsEventRecord,
  type AcsOverview,
  type AcsParameterMapping,
  type AcsSyncResponse,
  type AcsVendorProfile,
} from "./genieacs-types";

type Supabase = ReturnType<typeof createSupabaseServerClient>;

const DEVICE_SELECT =
  "*, customers(id, full_name, account_number, pppoe_username, status), olt_onus(id, serial_number, status, rx_power, tx_power, pon_index, onu_index)";

const MIGRATION_HINT = ACS_MIGRATION_HINT;

export class AcsMigrationError extends Error {
  migrationRequired: string;

  constructor(message: string) {
    super(message);
    this.name = "AcsMigrationError";
    this.migrationRequired = MIGRATION_HINT;
  }
}

export function migrationRequiredFor(error: unknown): boolean {
  return isMissingTableError(error) || isMissingColumnError(error);
}

export function dbErrorResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (migrationRequiredFor(error)) {
    return {
      status: 503,
      body: {
        error: `Database migration required. Run ${MIGRATION_HINT} in the Supabase SQL editor.`,
        migrationRequired: MIGRATION_HINT,
      },
    };
  }
  const message = error instanceof Error ? error.message : "Database operation failed.";
  return { status: 500, body: { error: message } };
}

// ---------------------------------------------------------------------------
// Vendor profiles
// ---------------------------------------------------------------------------

const DEFAULT_PROFILES: Array<Omit<AcsVendorProfile, "id" | "created_at" | "updated_at" | "mappings">> = [
  { vendor: "Generic", model_pattern: "*", data_model: "TR-098", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "Default InternetGatewayDevice data model fallback." },
  { vendor: "Generic", model_pattern: "*", data_model: "TR-181", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "Default Device data model fallback." },
  { vendor: "VSOL", model_pattern: "*", data_model: "TR-098", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "VSOL TR-069 ONUs using InternetGatewayDevice (verify per model)." },
  { vendor: "Huawei", model_pattern: "*", data_model: "TR-098", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "Huawei ONTs (verify per firmware)." },
  { vendor: "ZTE", model_pattern: "*", data_model: "TR-098", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "ZTE ONTs (verify per firmware)." },
  { vendor: "FiberHome", model_pattern: "*", data_model: "TR-098", supports_wifi: true, supports_reboot: true, supports_diagnostics: true, supports_firmware_upgrade: false, notes: "FiberHome ONTs (verify per firmware)." },
];

export async function listVendorProfiles(
  supabase: Supabase,
): Promise<{ profiles: AcsVendorProfile[]; migrationRequired: string | null }> {
  const profilesRes = await supabase
    .from("acs_vendor_profiles")
    .select("*")
    .order("vendor", { ascending: true })
    .order("data_model", { ascending: true });

  if (profilesRes.error) {
    if (migrationRequiredFor(profilesRes.error)) {
      return { profiles: [], migrationRequired: MIGRATION_HINT };
    }
    throw profilesRes.error;
  }

  let rows = (profilesRes.data ?? []) as AcsVendorProfile[];
  if (rows.length === 0) {
    const seeded = await supabase.from("acs_vendor_profiles").insert(DEFAULT_PROFILES).select("*");
    if (seeded.error && !migrationRequiredFor(seeded.error)) throw seeded.error;
    rows = (seeded.data ?? []) as AcsVendorProfile[];
  }

  const mappingsRes = await supabase
    .from("acs_parameter_mappings")
    .select("*")
    .order("logical_key", { ascending: true });
  if (mappingsRes.error && !migrationRequiredFor(mappingsRes.error)) throw mappingsRes.error;
  const mappings = (mappingsRes.data ?? []) as AcsParameterMapping[];

  const profiles = rows.map((row) => ({
    ...row,
    mappings: mappings.filter((mapping) => mapping.profile_id === row.id),
  }));

  return { profiles, migrationRequired: null };
}

// ---------------------------------------------------------------------------
// Device mapping helpers
// ---------------------------------------------------------------------------

function mapDeviceRow(row: Record<string, unknown>): AcsDeviceListItem {
  const { customers, olt_onus, ...rest } = row;
  const record = rest as unknown as AcsDeviceRecord;
  record.parameters = (record.parameters && typeof record.parameters === "object" ? record.parameters : {}) as Record<string, string>;
  return {
    ...record,
    customer: (customers as AcsDeviceListItem["customer"]) ?? null,
    gpon: (olt_onus as AcsDeviceListItem["gpon"]) ?? null,
  };
}

function deviceLabel(row: { manufacturer?: string | null; model?: string | null; serial_number?: string | null; acs_device_id?: string | null }): string {
  const parts = [row.manufacturer, row.model].filter(Boolean).join(" ");
  if (parts) return row.serial_number ? `${parts} (${row.serial_number})` : parts;
  return row.serial_number ?? row.acs_device_id ?? "ACS device";
}

function extractUsernameParam(params: Record<string, string>): string | null {
  const key = Object.keys(params).find((candidate) => candidate.endsWith(".Username") && params[candidate]?.trim());
  return key ? params[key].trim() : null;
}

function toDiscoveredFromRecord(device: AcsDeviceRecord): AcsDiscoveredInfo {
  const doc: Record<string, unknown> = {
    ...device.parameters,
    _id: device.acs_device_id,
    _lastInform: device.last_inform ?? undefined,
    _deviceId: {
      _Manufacturer: device.manufacturer,
      _OUI: device.oui,
      _ProductClass: device.product_class,
      _SerialNumber: device.serial_number,
      _FirmwareVersion: device.firmware_version,
    },
  };
  const discovered = discoverDevice(doc);
  return {
    ...discovered,
    dataModel: discovered.dataModel ?? device.data_model,
    manufacturer: discovered.manufacturer ?? device.manufacturer,
    oui: discovered.oui ?? device.oui,
    productClass: discovered.productClass ?? device.product_class,
    model: discovered.model ?? device.model,
    serialNumber: discovered.serialNumber ?? device.serial_number,
    firmwareVersion: discovered.firmwareVersion ?? device.firmware_version,
    hardwareVersion: discovered.hardwareVersion ?? device.hardware_version,
    wanIp: discovered.wanIp ?? device.wan_ip,
    wanStatus: discovered.wanStatus ?? device.wan_status,
    wifiSsid: discovered.wifiSsid ?? device.wifi_ssid,
    lastInform: discovered.lastInform ?? device.last_inform,
  };
}

// ---------------------------------------------------------------------------
// Sync (one pass from the NBI or mock store)
// ---------------------------------------------------------------------------

export async function syncAcsDevices(): Promise<AcsSyncResponse> {
  const config = getGenieacsConfig();
  let fetchedDocs: Awaited<ReturnType<typeof listAcsDeviceDocuments>>;
  try {
    fetchedDocs = await listAcsDeviceDocuments();
  } catch (error) {
    const ge = error instanceof GenieacsError ? error : null;
    await writeLog({
      event_type: "sync_error",
      description: `ACS sync failed (${ge?.state ?? "error"}): ${ge?.message ?? "Unknown error"}.`,
      metadata: { module: "acs", mode: config.mode, state: ge?.state ?? "error" },
    });
    throw error;
  }

  const supabase = createSupabaseServerClient();
  const { profiles, migrationRequired } = await listVendorProfiles(supabase);
  if (migrationRequired) throw new AcsMigrationError(`Run ${migrationRequired} first.`);

  const [customersRes, onusRes, existingRes] = await Promise.all([
    supabase
      .from("customers")
      .select("id, pppoe_username, olt_onu_serial")
      .neq("status", "deleted"),
    supabase.from("olt_onus").select("id, serial_number").limit(2000),
    supabase.from("acs_devices").select("id, acs_device_id, connection_status, compatibility_status, customer_id, onu_id"),
  ]);

  if (customersRes.error) throw customersRes.error;
  if (onusRes.error && !migrationRequiredFor(onusRes.error)) throw onusRes.error;
  if (existingRes.error) throw existingRes.error;

  const customers = (customersRes.data ?? []) as Array<{ id: string; pppoe_username: string | null; olt_onu_serial: string | null }>;
  const onus = ((onusRes.data ?? []) as Array<{ id: string; serial_number: string | null }>).filter(Boolean);
  const existing = new Map(
    ((existingRes.data ?? []) as Array<{ id: string; acs_device_id: string; connection_status: string | null; compatibility_status: string | null; customer_id: string | null; onu_id: string | null }>).map(
      (row) => [row.acs_device_id, row],
    ),
  );

  const customerBySerial = new Map<string, string>();
  const customerByUsername = new Map<string, string>();
  for (const customer of customers) {
    if (customer.olt_onu_serial?.trim()) {
      customerBySerial.set(customer.olt_onu_serial.trim().toUpperCase(), customer.id);
    }
    if (customer.pppoe_username?.trim()) {
      customerByUsername.set(customer.pppoe_username.trim().toLowerCase(), customer.id);
    }
  }
  const onuBySerial = new Map<string, string>();
  for (const onu of onus) {
    if (onu.serial_number?.trim()) onuBySerial.set(onu.serial_number.trim().toUpperCase(), onu.id);
  }

  const nowIso = new Date().toISOString();
  let created = 0;
  let updated = 0;
  let linkedCustomers = 0;
  const newEvents: Array<{ acs_device_id: string; event_type: string; message: string; payload: Record<string, unknown> }> = [];

  for (const doc of fetchedDocs.documents) {
    const discovered = discoverDevice(doc);
    const profile = selectVendorProfile(profiles, discovered);
    const compatibility = determineCompatibility(discovered, profile);
    const connectionStatus = determineConnectionStatus(discovered.lastInform);
    const rawParams = extractParameters(doc);

    const serialKey = (discovered.serialNumber ?? "").trim().toUpperCase();
    const username = extractUsernameParam(rawParams);
    const customerId =
      (serialKey && customerBySerial.get(serialKey)) ||
      (username ? customerByUsername.get(username.toLowerCase()) : undefined) ||
      null;
    const onuId = (serialKey && onuBySerial.get(serialKey)) || null;

    const row = {
      acs_device_id: doc._id,
      customer_id: customerId,
      onu_id: onuId,
      profile_id: profile?.id ?? null,
      manufacturer: discovered.manufacturer,
      oui: discovered.oui,
      product_class: discovered.productClass,
      model: discovered.model,
      serial_number: discovered.serialNumber,
      firmware_version: discovered.firmwareVersion,
      hardware_version: discovered.hardwareVersion,
      data_model: discovered.dataModel as AcsDataModel | null,
      compatibility_status: compatibility,
      connection_status: connectionStatus,
      last_inform: discovered.lastInform,
      wan_ip: discovered.wanIp,
      wan_status: discovered.wanStatus,
      wifi_ssid: discovered.wifiSsid,
      parameters: redactParameters(rawParams),
      synced_at: nowIso,
      updated_at: nowIso,
    };

    const previous = existing.get(doc._id);
    const { data: saved, error: saveError } = await supabase
      .from("acs_devices")
      .upsert(row, { onConflict: "acs_device_id" })
      .select("id")
      .single();
    if (saveError) throw saveError;

    if (!previous) {
      created += 1;
      newEvents.push({
        acs_device_id: saved.id,
        event_type: "device_discovered",
        message: `New ACS device: ${deviceLabel(row)} (${row.data_model ?? "no data model"}).`,
        payload: { acs_device_id: doc._id, manufacturer: row.manufacturer, model: row.model },
      });
    } else {
      updated += 1;
      if (previous.connection_status !== connectionStatus) {
        newEvents.push({
          acs_device_id: saved.id,
          event_type: "connection_status_changed",
          message: `${deviceLabel(row)} connection changed from ${previous.connection_status ?? "unknown"} to ${connectionStatus}.`,
          payload: { from: previous.connection_status, to: connectionStatus },
        });
      }
      if (previous.compatibility_status !== compatibility) {
        newEvents.push({
          acs_device_id: saved.id,
          event_type: "compatibility_changed",
          message: `${deviceLabel(row)} compatibility changed from ${previous.compatibility_status ?? "unknown"} to ${compatibility}.`,
          payload: { from: previous.compatibility_status, to: compatibility },
        });
      }
    }
    if (customerId && previous?.customer_id !== customerId) linkedCustomers += 1;
  }

  if (newEvents.length > 0) {
    const { error: eventsError } = await supabase.from("acs_events").insert(newEvents);
    if (eventsError && !migrationRequiredFor(eventsError)) throw eventsError;
  }

  await writeLog({
    event_type: "sync_complete",
    description: `ACS sync completed in ${fetchedDocs.mode} mode: ${fetchedDocs.documents.length} device(s), ${created} new, ${updated} updated.`,
    metadata: {
      module: "acs",
      mode: fetchedDocs.mode,
      fetched: fetchedDocs.documents.length,
      created,
      updated,
      linkedCustomers,
    },
  });

  return {
    ok: true,
    state: fetchedDocs.mode === "mock" ? "mock" : "connected",
    mode: fetchedDocs.mode,
    message:
      fetchedDocs.mode === "mock"
        ? `Synced ${fetchedDocs.documents.length} mock ACS device(s).`
        : `Synced ${fetchedDocs.documents.length} ACS device(s) from GenieACS NBI.`,
    fetched: fetchedDocs.documents.length,
    created,
    updated,
    linkedCustomers,
    eventsCreated: newEvents.length,
    syncedAt: nowIso,
    adapter: getAcsAdapterInfo(config),
  };
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

const EMPTY_COUNTS: AcsCounts = {
  total: 0,
  online: 0,
  offline: 0,
  stale: 0,
  unknown: 0,
  compatible: 0,
  partial: 0,
  unsupported: 0,
  compatibilityUnknown: 0,
  linkedCustomers: 0,
};

export async function getAcsOverview(): Promise<AcsOverview> {
  const config = getGenieacsConfig();
  const adapter = getAcsAdapterInfo(config);
  const acsInformUrl = getAcsInformUrl();
  const capturedAt = new Date().toISOString();
  const supabase = createSupabaseServerClient();

  const devicesRes = await supabase
    .from("acs_devices")
    .select("id, acs_device_id, manufacturer, model, serial_number, connection_status, compatibility_status, customer_id, synced_at");

  if (devicesRes.error) {
    if (migrationRequiredFor(devicesRes.error)) {
      return {
        capturedAt,
        migrationRequired: MIGRATION_HINT,
        acsInformUrl,
        adapter,
        counts: { ...EMPTY_COUNTS },
        lastSyncAt: null,
        recentActions: [],
        recentEvents: [],
        profileCount: 0,
      };
    }
    throw devicesRes.error;
  }

  const devices = (devicesRes.data ?? []) as Array<{
    id: string;
    acs_device_id: string;
    manufacturer: string | null;
    model: string | null;
    serial_number: string | null;
    connection_status: string | null;
    compatibility_status: string | null;
    customer_id: string | null;
    synced_at: string | null;
  }>;

  const counts: AcsCounts = { ...EMPTY_COUNTS, total: devices.length };
  const labels = new Map<string, string>();
  let lastSyncAt: string | null = null;

  for (const device of devices) {
    labels.set(device.id, deviceLabel(device));
    if (device.connection_status === "online") counts.online += 1;
    else if (device.connection_status === "offline") counts.offline += 1;
    else if (device.connection_status === "stale") counts.stale += 1;
    else counts.unknown += 1;

    if (device.compatibility_status === "compatible") counts.compatible += 1;
    else if (device.compatibility_status === "partial") counts.partial += 1;
    else if (device.compatibility_status === "unsupported") counts.unsupported += 1;
    else counts.compatibilityUnknown += 1;

    if (device.customer_id) counts.linkedCustomers += 1;
    if (device.synced_at && (!lastSyncAt || device.synced_at > lastSyncAt)) lastSyncAt = device.synced_at;
  }

  const [actionsRes, eventsRes, profilesRes] = await Promise.all([
    supabase.from("acs_actions").select("*").order("requested_at", { ascending: false }).limit(15),
    supabase.from("acs_events").select("*").order("occurred_at", { ascending: false }).limit(15),
    supabase.from("acs_vendor_profiles").select("id", { count: "exact", head: true }),
  ]);

  const recentActions = ((actionsRes.error ? [] : actionsRes.data ?? []) as AcsActionRecord[]).map((action) => ({
    ...action,
    device_label: labels.get(action.acs_device_id) ?? null,
  }));
  const recentEvents = ((eventsRes.error ? [] : eventsRes.data ?? []) as AcsEventRecord[]).map((event) => ({
    ...event,
    device_label: labels.get(event.acs_device_id) ?? null,
  }));

  return {
    capturedAt,
    migrationRequired: null,
    acsInformUrl,
    adapter,
    counts,
    lastSyncAt,
    recentActions,
    recentEvents,
    profileCount: profilesRes.error ? 0 : profilesRes.count ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Device list
// ---------------------------------------------------------------------------

export async function listAcsDevices(options: {
  search?: string;
  status?: string;
  compatibility?: string;
  page?: number;
  pageSize?: number;
}): Promise<AcsDeviceListResponse> {
  const supabase = createSupabaseServerClient();
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(100, Math.max(5, options.pageSize ?? 25));

  let query = supabase.from("acs_devices").select(DEVICE_SELECT, { count: "exact" });

  const search = (options.search ?? "").trim().replace(/[,()%*]/g, " ").replace(/\s+/g, " ").slice(0, 80);
  if (search) {
    const term = `%${search}%`;
    query = query.or(
      [
        `manufacturer.ilike.${term}`,
        `model.ilike.${term}`,
        `serial_number.ilike.${term}`,
        `acs_device_id.ilike.${term}`,
        `wifi_ssid.ilike.${term}`,
        `wan_ip.ilike.${term}`,
        `firmware_version.ilike.${term}`,
      ].join(","),
    );
  }
  if (options.status && ["online", "offline", "stale", "unknown"].includes(options.status)) {
    query = query.eq("connection_status", options.status);
  }
  if (
    options.compatibility &&
    ["compatible", "partial", "unsupported", "unknown"].includes(options.compatibility)
  ) {
    query = query.eq("compatibility_status", options.compatibility);
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data, error, count } = await query
    .order("last_inform", { ascending: false, nullsFirst: false })
    .range(from, to);

  if (error) {
    if (migrationRequiredFor(error)) {
      return { devices: [], total: 0, page, pageSize, totalPages: 0, migrationRequired: MIGRATION_HINT };
    }
    throw error;
  }

  const total = count ?? 0;
  return {
    devices: ((data ?? []) as Record<string, unknown>[]).map(mapDeviceRow),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    migrationRequired: null,
  };
}

// ---------------------------------------------------------------------------
// Device detail (+ inferred completion of queued live tasks on next inform)
// ---------------------------------------------------------------------------

export async function getAcsDeviceDetail(id: string): Promise<AcsDeviceDetail | null> {
  const supabase = createSupabaseServerClient();

  const deviceRes = await supabase.from("acs_devices").select(DEVICE_SELECT).eq("id", id).maybeSingle();
  if (deviceRes.error) throw deviceRes.error;
  if (!deviceRes.data) return null;

  const device = mapDeviceRow(deviceRes.data as Record<string, unknown>);
  const discovered = toDiscoveredFromRecord(device);
  const config = getGenieacsConfig();
  const adapter = getAcsAdapterInfo(config);

  const [actionsRes, eventsRes, profilesResult] = await Promise.all([
    supabase.from("acs_actions").select("*").eq("acs_device_id", device.id).order("requested_at", { ascending: false }).limit(50),
    supabase.from("acs_events").select("*").eq("acs_device_id", device.id).order("occurred_at", { ascending: false }).limit(50),
    listVendorProfiles(supabase),
  ]);

  if (actionsRes.error) throw actionsRes.error;
  if (eventsRes.error) throw eventsRes.error;

  let actions = (actionsRes.data ?? []) as AcsActionRecord[];
  const events = (eventsRes.data ?? []) as AcsEventRecord[];
  const profile = profilesResult.profiles.find((item) => item.id === device.profile_id) ?? null;

  let taskRefreshError: string | null = null;

  // Live mode only: infer task completion when the device informs after the request.
  if (config.mode === "live") {
    const pending = actions.filter(
      (action) =>
        action.submission_status === "submitted" &&
        (action.execution_status === "queued" || action.execution_status === "unknown"),
    );
    if (pending.length > 0) {
      try {
        const liveDoc = await getLiveDeviceDocument(device.acs_device_id);
        const lastInformRaw = liveDoc?._lastInform;
        const lastInform = lastInformRaw ? new Date(String(lastInformRaw)) : null;
        if (lastInform && !Number.isNaN(lastInform.getTime())) {
          const informIso = lastInform.toISOString();
          const completedIds = pending
            .filter((action) => lastInform.getTime() > new Date(action.requested_at).getTime())
            .map((action) => action.id);
          if (completedIds.length > 0) {
            await supabase
              .from("acs_actions")
              .update({ execution_status: "completed", completed_at: informIso })
              .in("id", completedIds);
            actions = actions.map((action) =>
              completedIds.includes(action.id)
                ? { ...action, execution_status: "completed" as const, completed_at: informIso }
                : action,
            );
          }
          if (informIso !== device.last_inform) {
            const nextConnection = determineConnectionStatus(informIso);
            await supabase
              .from("acs_devices")
              .update({ last_inform: informIso, connection_status: nextConnection, updated_at: new Date().toISOString() })
              .eq("id", device.id);
            device.last_inform = informIso;
            device.connection_status = nextConnection;
          }
        }
      } catch (error) {
        taskRefreshError =
          error instanceof Error ? error.message : "Could not check task results on GenieACS.";
      }
    }
  }

  return {
    device,
    profile,
    discovered,
    actions,
    events,
    adapter,
    taskRefreshError,
  };
}

// ---------------------------------------------------------------------------
// Action helpers
// ---------------------------------------------------------------------------

export async function executeAcsAction(options: {
  supabase: Supabase;
  device: AcsDeviceRecord;
  actionType: string;
  task: Record<string, unknown>;
  storedPayload: Record<string, unknown>;
  description: string;
  requestedBy: string | null;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { supabase, device, actionType, task, storedPayload, description, requestedBy } = options;
  const config = getGenieacsConfig();
  const requestedAt = new Date().toISOString();

  try {
    const result = await submitAcsTask(device.acs_device_id, task);
    const insertRes = await supabase
      .from("acs_actions")
      .insert({
        acs_device_id: device.id,
        action_type: actionType,
        payload: storedPayload,
        acs_task_id: result.taskId,
        submission_status: "submitted",
        execution_status: result.completion === "completed" ? "completed" : "queued",
        requested_by: requestedBy,
        requested_at: requestedAt,
        completed_at: result.completion === "completed" ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (insertRes.error) throw insertRes.error;

    const eventRes = await supabase.from("acs_events").insert({
      acs_device_id: device.id,
      event_type: "task_submitted",
      message: description,
      payload: { action_type: actionType, mode: config.mode, submission_status: "submitted" },
    });
    if (eventRes.error && !migrationRequiredFor(eventRes.error)) throw eventRes.error;

    await writeLog({
      event_type: "system",
      description: `ACS ${actionType} submitted for ${deviceLabel(device)} (${config.mode} mode): ${description}`,
      metadata: {
        module: "acs",
        action_id: insertRes.data.id,
        acs_device_id: device.acs_device_id,
        action_type: actionType,
        mode: config.mode,
      },
    });

    return { status: 200, body: { ok: true, mode: config.mode, action: insertRes.data } };
  } catch (error) {
    if (error instanceof GenieacsError) {
      let failedAction: unknown = null;
      const failRes = await supabase
        .from("acs_actions")
        .insert({
          acs_device_id: device.id,
          action_type: actionType,
          payload: storedPayload,
          submission_status: "failed",
          execution_status: "unknown",
          error_message: error.message,
          requested_by: requestedBy,
          requested_at: requestedAt,
        })
        .select()
        .single();
      if (!failRes.error) failedAction = failRes.data;

      const failEvent = await supabase.from("acs_events").insert({
        acs_device_id: device.id,
        event_type: "task_failed",
        message: `ACS ${actionType} submission failed: ${error.message}`,
        payload: { action_type: actionType, state: error.state, mode: config.mode },
      });
      if (failEvent.error && !migrationRequiredFor(failEvent.error)) throw failEvent.error;

      await writeLog({
        event_type: "sync_error",
        description: `ACS ${actionType} failed for ${deviceLabel(device)} (${error.state}): ${error.message}`,
        metadata: { module: "acs", acs_device_id: device.acs_device_id, action_type: actionType, state: error.state },
      });

      return {
        status: 502,
        body: { error: error.message, state: error.state, action: failedAction },
      };
    }
    return dbErrorResponse(error);
  }
}

export async function loadDeviceForAction(id: string): Promise<{
  supabase: Supabase;
  device: AcsDeviceRecord;
  discovered: AcsDiscoveredInfo;
  profile: AcsVendorProfile | null;
} | null> {
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase.from("acs_devices").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const device = mapDeviceRow(data as Record<string, unknown>);
  const discovered = toDiscoveredFromRecord(device);
  const { profiles } = await listVendorProfiles(supabase);
  const profile = profiles.find((item) => item.id === device.profile_id) ?? null;
  return { supabase, device, discovered, profile };
}
