export type GeoJsonLineString = {
  type: "LineString";
  coordinates: Array<[number, number]>; // [longitude, latitude]
};

export type FiberPole = {
  id: string;
  code: string;
  label: string | null;
  pole_type: string;
  status: string;
  latitude: number;
  longitude: number;
  address: string | null;
  notes: string | null;
  created_at: string;
};

export type FiberOdf = {
  id: string;
  code: string;
  name: string;
  olt_device_id: string | null;
  total_ports: number | null;
  used_ports: number;
  status: string;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  notes: string | null;
  created_at: string;
};

export type FiberPonPort = {
  id: string;
  olt_device_id: string;
  port_name: string;
  pon_index: string;
  admin_status: string;
  oper_status: string;
  max_onus: number | null;
  registered_onus: number;
  online_onus: number;
  avg_rx_dbm: number | null;
  /** Live PON transmit power read from the OLT transceiver (dBm). */
  tx_power_dbm?: number | null;
};

export type FiberSplitterPort = {
  id: string;
  splitter_id: string;
  port_number: number;
  status: "available" | "occupied" | "reserved" | "damaged";
  customer_id: string | null;
  onu_id: string | null;
  notes: string | null;
  customer_name?: string | null;
  pppoe_username?: string | null;
  customer_status?: string | null;
  onu_serial?: string | null;
  rx_power?: number | null;
  tx_power?: number | null;
  feeds_splitter_code?: string | null;
};

export type FiberSplitter = {
  id: string;
  code: string;
  name: string | null;
  fdb_id: string;
  split_ratio: string;
  input_count: number;
  output_count: number;
  status: string;
  notes: string | null;
  technology: string | null;
  ratio: string | null;
  parent_splitter_id?: string | null;
  parent_splitter_code?: string | null;
  parent_port_number?: number | null;
  ports: FiberSplitterPort[];
  used_ports: number;
  available_ports: number;
};

export type FiberFdb = {
  id: string;
  code: string;
  name: string;
  odf_id: string | null;
  pon_port_id: string | null;
  pole_id: string | null;
  status: string;
  capacity: number | null;
  latitude: number;
  longitude: number;
  address: string | null;
  notes: string | null;
  splitters: FiberSplitter[];
  used_ports: number;
  total_ports: number;
};

export type FiberCore = {
  id: string;
  cable_id: string;
  core_number: number;
  tube_color: string | null;
  core_color: string | null;
  status: "available" | "occupied" | "reserved" | "damaged";
  assigned_to_type: string | null;
  assigned_to_id: string | null;
  notes: string | null;
};

export type FiberCable = {
  id: string;
  code: string;
  name: string;
  cable_type: "feeder" | "distribution" | "drop" | "backbone";
  installation_type: "aerial" | "underground" | "duct" | "indoor";
  core_count: number;
  length_meters: number | null;
  status: "active" | "planned" | "maintenance" | "damaged" | "retired";
  from_node_type: string | null;
  from_node_id: string | null;
  to_node_type: string | null;
  to_node_id: string | null;
  geometry_geojson: GeoJsonLineString | null;
  notes: string | null;
  core_summary: {
    available: number;
    occupied: number;
    reserved: number;
    damaged: number;
  };
};

export type FiberSplice = {
  id: string;
  code: string | null;
  pole_id: string | null;
  fdb_id: string | null;
  source_core_id: string;
  target_core_id: string;
  loss_db: number | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  spliced_at: string;
};

export type FiberOutage = {
  id: string;
  title: string;
  description: string | null;
  severity: "critical" | "high" | "medium" | "low" | "info";
  status: "open" | "investigating" | "mitigated" | "resolved";
  affected_entity_type: string | null;
  affected_entity_id: string | null;
  latitude: number | null;
  longitude: number | null;
  geometry_geojson: GeoJsonLineString | null;
  affected_customer_count: number;
  started_at: string;
  resolved_at: string | null;
};

export type FiberMaintenance = {
  id: string;
  title: string;
  description: string | null;
  entity_type: string | null;
  entity_id: string | null;
  status: "scheduled" | "in_progress" | "completed" | "cancelled";
  scheduled_start: string | null;
  scheduled_end: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
};

export type FiberOltDevice = {
  id: string;
  device_name: string;
  device_type: string;
  management_ip: string | null;
  connection_status: string | null;
  last_seen: string | null;
  vendor: string | null;
  model: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type FiberCustomerMarker = {
  id: string;
  account_number: string;
  full_name: string;
  pppoe_username: string;
  status: string;
  address: string | null;
  contact_number: string | null;
  plan_name: string | null;
  latitude: number | null;
  longitude: number | null;
  olt_pon: string | null;
  olt_onu_id: string | null;
  olt_onu_serial: string | null;
  splitter_port_id: string | null;
  onu_id: string | null;
  rx_power: number | null;
  tx_power: number | null;
  gpon_state: string | null;
  connection_fdb_id?: string | null;
  connection_fdb_code?: string | null;
  connection_fdb_name?: string | null;
  connection_splitter_code?: string | null;
  connection_splitter_port?: number | null;
  connection_splitter_ratio?: string | null;
};

export type FiberMapPayload = {
  capturedAt: string;
  migrationRequired: string | null;
  olts: FiberOltDevice[];
  ponPorts: FiberPonPort[];
  odfs: FiberOdf[];
  poles: FiberPole[];
  fdbs: FiberFdb[];
  cables: FiberCable[];
  splices: FiberSplice[];
  outages: FiberOutage[];
  maintenance: FiberMaintenance[];
  customers: FiberCustomerMarker[];
  unplacedCustomers: FiberCustomerMarker[];
  onus: Array<{
    id: string;
    serial_number: string | null;
    pon_index: string | null;
    onu_index: string | null;
    rx_power: number | null;
    tx_power: number | null;
    status: string | null;
  }>;
  summary: {
    olts: number;
    odfs: number;
    poles: number;
    fdbs: number;
    splitters: number;
    usedSplitterPorts: number;
    totalSplitterPorts: number;
    cables: number;
    totalCableMeters: number;
    placedCustomers: number;
    unplacedCustomers: number;
    openOutages: number;
    activeMaintenance: number;
  };
};

export function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: string }).code;
  const message = (error as { message?: string }).message ?? "";
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /does not exist|could not find the table/i.test(message)
  );
}

export function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: string }).code;
  const message = (error as { message?: string }).message ?? "";
  return code === "42703" || code === "PGRST204" || /column .* does not exist/i.test(message);
}

export function computeGeoJsonLengthMeters(geo: GeoJsonLineString | null): number | null {
  if (!geo || geo.type !== "LineString" || geo.coordinates.length < 2) return null;
  let total = 0;
  for (let i = 1; i < geo.coordinates.length; i++) {
    const [lng1, lat1] = geo.coordinates[i - 1];
    const [lng2, lat2] = geo.coordinates[i];
    total += haversineMeters(lat1, lng1, lat2, lng2);
  }
  return Math.round(total * 10) / 10;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const PHASE1_MIGRATION_HINT =
  "supabase/migrations/20261226_001_phase1_existing_table_extensions.sql and 20261226_002_phase1_gis_olt_acs_ops_tables.sql";
