# Instabox Network Monitoring

## Purpose

This integration adds a persistent network-monitoring worker and read-only API
surface for the existing CopeNet application. It does not replace the existing
MikroTik or VSOL modules.

## Apply Supabase migration

Run the migration from `supabase/migrations/003_network_monitoring.sql` in the
Supabase SQL editor or through the project's Supabase migration process.

The migration creates:

- `network_devices`
- `network_metrics`
- `olt_onus`
- `customer_onu_mapping`
- `network_alerts`
- `monitoring_logs`

## Configure the worker

Copy `.env.example` to the worker environment and set only the credentials for
services that are permitted to be used.

Use a MikroTik account with read-only RouterOS permissions. Do not expose API
port `8728` publicly. Use a restricted WireGuard or ZeroTier tunnel and the
existing secure management address.

Configure the VSOL SNMP community and allowed manager address on the OLT.
The OLT remains private on UDP port `161`.

## Run

```sh
npm ci
npm run build
npm run worker
```

The worker polls network telemetry every 60 seconds by default. Set
`NETWORK_POLL_INTERVAL_MS` for a different interval.

## API endpoints

- `GET /api/network/health`
- `GET /api/network/router`
- `GET /api/network/pppoe`
- `GET /api/network/bandwidth`
- `GET /api/network/olt`
- `GET /api/network/onus`
- `GET /api/network/alerts`
- `POST /api/network/sync`
- `POST /api/network/alerts/acknowledge`

These endpoints require the existing administrator login cookie.

## Verification

Before production use, verify with actual devices:

1. Confirm the MikroTik read-only account can authenticate.
2. Confirm active PPPoE sessions and interface counters are returned.
3. Confirm VSOL SNMP v1 or v2c connectivity and the configured OIDs.
4. Confirm ONU serial/location data is valid.
5. Apply the Supabase migration and confirm writes.
6. Verify stale/unavailable readings are represented correctly.

An OLT/ONU status of `unknown` is not an online/offline value. The project must
not infer an offline ONU state without a supported status OID or measured
disconnect event.
