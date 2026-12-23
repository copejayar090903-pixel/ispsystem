-- NOC dashboard monitoring tables (history + health).
-- Existing tables (customers, plans, bills, payments, activity_logs,
-- network_devices, network_metrics, olt_onus, network_alerts, monitoring_logs)
-- are reused as-is.

create table if not exists public.router_monitoring_logs (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.network_devices(id) on delete cascade,
  cpu_load double precision,
  memory_used_pct double precision,
  active_pppoe integer,
  uptime text,
  version text,
  recorded_at timestamptz not null default now()
);

create index if not exists router_monitoring_logs_device_recorded_idx
  on public.router_monitoring_logs(device_id, recorded_at desc);

create table if not exists public.bandwidth_logs (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.network_devices(id) on delete cascade,
  interface_name text,
  rx_bytes double precision not null default 0,
  tx_bytes double precision not null default 0,
  rx_mbps double precision,
  tx_mbps double precision,
  recorded_at timestamptz not null default now()
);

create index if not exists bandwidth_logs_device_recorded_idx
  on public.bandwidth_logs(device_id, recorded_at desc);
create index if not exists bandwidth_logs_recorded_idx
  on public.bandwidth_logs(recorded_at desc);

create table if not exists public.system_health_logs (
  id uuid primary key default gen_random_uuid(),
  component text not null,
  status text not null check (status in ('healthy', 'warning', 'critical', 'neutral')),
  detail text,
  recorded_at timestamptz not null default now()
);

create index if not exists system_health_logs_component_recorded_idx
  on public.system_health_logs(component, recorded_at desc);

alter table public.router_monitoring_logs enable row level security;
alter table public.bandwidth_logs enable row level security;
alter table public.system_health_logs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'router_monitoring_logs'
      and policyname = 'Authenticated users can read router monitoring logs'
  ) then
    create policy "Authenticated users can read router monitoring logs"
      on public.router_monitoring_logs for select to authenticated using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bandwidth_logs'
      and policyname = 'Authenticated users can read bandwidth logs'
  ) then
    create policy "Authenticated users can read bandwidth logs"
      on public.bandwidth_logs for select to authenticated using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'system_health_logs'
      and policyname = 'Authenticated users can read system health logs'
  ) then
    create policy "Authenticated users can read system health logs"
      on public.system_health_logs for select to authenticated using (true);
  end if;
end $$;
