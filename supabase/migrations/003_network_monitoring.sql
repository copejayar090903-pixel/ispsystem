create table if not exists public.network_devices (
  id uuid primary key default gen_random_uuid(),
  device_name text not null,
  device_type text not null check (device_type in ('mikrotik', 'olt')),
  management_ip text,
  connection_status text not null default 'unknown'
    check (connection_status in ('online', 'offline', 'degraded', 'unknown')),
  last_seen timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (device_type, device_name)
);

create table if not exists public.network_metrics (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.network_devices(id) on delete cascade,
  metric_type text not null,
  metric_value double precision not null,
  unit text,
  recorded_at timestamptz not null default now()
);

create index if not exists network_metrics_device_recorded_idx
  on public.network_metrics(device_id, recorded_at desc);

create table if not exists public.olt_onus (
  id uuid primary key default gen_random_uuid(),
  olt_device_id uuid not null references public.network_devices(id) on delete cascade,
  serial_number text,
  mac_address text,
  pon_index text,
  onu_index text,
  status text not null default 'unknown'
    check (status in ('online', 'offline', 'unknown')),
  rx_power double precision,
  tx_power double precision,
  last_seen timestamptz,
  updated_at timestamptz not null default now(),
  unique (olt_device_id, serial_number)
);

create index if not exists olt_onus_olt_status_idx
  on public.olt_onus(olt_device_id, status);
create unique index if not exists olt_onus_location_unique_idx
  on public.olt_onus(olt_device_id, pon_index, onu_index);

create table if not exists public.customer_onu_mapping (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  onu_id uuid not null references public.olt_onus(id) on delete cascade,
  mapping_method text not null check (mapping_method in ('serial', 'mac', 'pon_onu', 'manual')),
  created_at timestamptz not null default now(),
  unique (customer_id),
  unique (onu_id)
);

create table if not exists public.network_alerts (
  id uuid primary key default gen_random_uuid(),
  device_id uuid references public.network_devices(id) on delete set null,
  alert_type text not null,
  severity text not null default 'warning'
    check (severity in ('info', 'warning', 'critical')),
  description text not null,
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'resolved')),
  acknowledged_by text,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists network_alerts_status_created_idx
  on public.network_alerts(status, created_at desc);
create unique index if not exists network_alerts_open_unique_idx
  on public.network_alerts(device_id, alert_type)
  where status = 'open';

create table if not exists public.monitoring_logs (
  id uuid primary key default gen_random_uuid(),
  worker_name text not null,
  device_id uuid references public.network_devices(id) on delete set null,
  event_type text not null,
  message text not null,
  status text not null check (status in ('ok', 'warning', 'error')),
  created_at timestamptz not null default now()
);

create index if not exists monitoring_logs_worker_created_idx
  on public.monitoring_logs(worker_name, created_at desc);

alter table public.network_devices enable row level security;
alter table public.network_metrics enable row level security;
alter table public.olt_onus enable row level security;
alter table public.customer_onu_mapping enable row level security;
alter table public.network_alerts enable row level security;
alter table public.monitoring_logs enable row level security;

create policy "Authenticated users can read network devices"
  on public.network_devices for select to authenticated using (true);
create policy "Authenticated users can read network metrics"
  on public.network_metrics for select to authenticated using (true);
create policy "Authenticated users can read OLT ONUs"
  on public.olt_onus for select to authenticated using (true);
create policy "Authenticated users can read ONU mappings"
  on public.customer_onu_mapping for select to authenticated using (true);
create policy "Authenticated users can read network alerts"
  on public.network_alerts for select to authenticated using (true);
create policy "Authenticated users can read monitoring logs"
  on public.monitoring_logs for select to authenticated using (true);

