export type AcsDataModel = "TR-098" | "TR-181" | "hybrid";
export type AcsCompatibility = "compatible" | "partial" | "unsupported" | "unknown";
export type AcsConnectionStatus = "online" | "offline" | "stale" | "unknown";

export type AcsAdapterState =
  | "connected"
  | "mock"
  | "auth_failed"
  | "timeout"
  | "offline"
  | "unsupported"
  | "not_configured"
  | "error";

export type AcsRequestedMode = "auto" | "mock" | "live";
export type AcsEffectiveMode = "live" | "mock";

export type AcsWifiPaths = {
  ssidPath: string | null;
  passwordPath: string | null;
  existingKeyPaths: string[];
};

export type AcsDiscoveredInfo = {
  dataModel: AcsDataModel | null;
  manufacturer: string | null;
  oui: string | null;
  productClass: string | null;
  model: string | null;
  serialNumber: string | null;
  firmwareVersion: string | null;
  hardwareVersion: string | null;
  wanIp: string | null;
  wanStatus: string | null;
  wifiSsid: string | null;
  lastInform: string | null;
  wifiPaths: AcsWifiPaths;
  diagnosticPaths: string[];
  parameterCount: number;
};

export type AcsAdapterInfo = {
  requestedMode: AcsRequestedMode;
  mode: AcsEffectiveMode;
  configured: boolean;
  baseUrlHost: string | null;
  hasAuth: boolean;
  timeoutMs: number;
};

export type AcsParameterMapping = {
  id: string;
  profile_id: string;
  logical_key: string;
  parameter_path: string;
  value_type: string;
  writable: boolean;
  description: string | null;
};

export type AcsVendorProfile = {
  id: string;
  vendor: string;
  model_pattern: string;
  data_model: AcsDataModel;
  supports_wifi: boolean;
  supports_reboot: boolean;
  supports_diagnostics: boolean;
  supports_firmware_upgrade: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  mappings: AcsParameterMapping[];
};

export type AcsDeviceRecord = {
  id: string;
  acs_device_id: string;
  customer_id: string | null;
  onu_id: string | null;
  profile_id: string | null;
  manufacturer: string | null;
  oui: string | null;
  product_class: string | null;
  model: string | null;
  serial_number: string | null;
  firmware_version: string | null;
  hardware_version: string | null;
  data_model: AcsDataModel | null;
  compatibility_status: AcsCompatibility;
  connection_status: AcsConnectionStatus;
  last_inform: string | null;
  wan_ip: string | null;
  wan_status: string | null;
  wifi_ssid: string | null;
  parameters: Record<string, string>;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AcsDeviceCustomer = {
  id: string;
  full_name: string | null;
  account_number: string | null;
  pppoe_username: string | null;
  status: string | null;
};

export type AcsDeviceGpon = {
  id: string;
  serial_number: string | null;
  status: string | null;
  rx_power: number | null;
  tx_power: number | null;
  pon_index: string | null;
  onu_index: string | null;
};

export type AcsDeviceListItem = AcsDeviceRecord & {
  customer: AcsDeviceCustomer | null;
  gpon: AcsDeviceGpon | null;
};

export type AcsActionRecord = {
  id: string;
  acs_device_id: string;
  action_type: string;
  payload: Record<string, unknown>;
  acs_task_id: string | null;
  submission_status: "pending" | "submitted" | "failed";
  execution_status: "unknown" | "queued" | "completed" | "fault" | "timeout";
  error_message: string | null;
  requested_by: string | null;
  requested_at: string;
  completed_at: string | null;
  device_label?: string | null;
};

export type AcsEventRecord = {
  id: string;
  acs_device_id: string;
  event_type: string;
  message: string | null;
  payload: Record<string, unknown>;
  occurred_at: string;
  device_label?: string | null;
};

export type AcsCounts = {
  total: number;
  online: number;
  offline: number;
  stale: number;
  unknown: number;
  compatible: number;
  partial: number;
  unsupported: number;
  compatibilityUnknown: number;
  linkedCustomers: number;
};

export type AcsOverview = {
  capturedAt: string;
  migrationRequired: string | null;
  acsInformUrl: string | null;
  adapter: AcsAdapterInfo;
  counts: AcsCounts;
  lastSyncAt: string | null;
  recentActions: AcsActionRecord[];
  recentEvents: AcsEventRecord[];
  profileCount: number;
  connectionCheck?: { state: AcsAdapterState; message: string } | null;
};

export type AcsDeviceDetail = {
  device: AcsDeviceListItem;
  profile: AcsVendorProfile | null;
  discovered: AcsDiscoveredInfo;
  actions: AcsActionRecord[];
  events: AcsEventRecord[];
  adapter: AcsAdapterInfo;
  taskRefreshError: string | null;
};

export type AcsDeviceListResponse = {
  devices: AcsDeviceListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  migrationRequired: string | null;
};

export type AcsSyncResponse = {
  ok: boolean;
  state: AcsAdapterState;
  mode: AcsEffectiveMode;
  message: string;
  fetched: number;
  created: number;
  updated: number;
  linkedCustomers: number;
  eventsCreated: number;
  syncedAt: string;
  adapter?: AcsAdapterInfo;
};

export const ACS_MIGRATION_HINT =
  "supabase/migrations/20261226_002_phase1_gis_olt_acs_ops_tables.sql";
