# Supabase Migrations (Phase 1)

These migrations are additive and safe to run against the existing production Supabase database. No existing tables are renamed, dropped, or truncated.

## Apply Order

Run in the Supabase SQL Editor (or via `supabase db push`):

1. `20261226_001_phase1_existing_table_extensions.sql`
   - Adds `latitude`, `longitude`, `deleted_at`, and `updated_at` to `customers`.
   - Adds vendor/model/adapter metadata columns to `network_devices`.
   - Adds hardware/state/ACS compatibility columns to `olt_onus`.
   - Adds `assigned_to` and `outage_id` to `network_alerts`.
2. `20261226_002_phase1_gis_olt_acs_ops_tables.sql`
   - Adds `pon_ports` and `onu_optical_history`.
   - Adds Fiber GIS tables using `latitude`/`longitude` and `geometry_geojson` (`jsonb`) — works with or without PostGIS.
   - Adds GenieACS metadata tables (`acs_vendor_profiles`, `acs_parameter_mappings`, `acs_devices`, `acs_actions`, `acs_events`). GenieACS MongoDB stays separate.
   - Adds `network_outages`, `maintenance_records`, `support_tickets`.
   - Adds `user_roles` and `role_permissions` for granular RBAC.
   - Enables RLS on every new table (no public anon policies; server routes use `SUPABASE_SERVICE_ROLE_KEY`).

## Verify After Applying

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
```

## Optional Future PostGIS Upgrade

If you later enable PostGIS (`CREATE EXTENSION IF NOT EXISTS postgis;`), you can add generated `geography(Point, 4326)` / `geography(LineString, 4326)` columns alongside the existing `latitude`, `longitude`, and `geometry_geojson` columns without breaking any queries.

## Rollback Order

To revert Phase 1 completely (reverse order):

1. `rollback/20261226_002_rollback.sql`
2. `rollback/20261226_001_rollback.sql`
