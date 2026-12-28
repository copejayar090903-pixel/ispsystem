# TR-069 / ACS: OLT provisioning guide and enrollment scan

The admin page at `/admin/acs` has three settings tabs:

1. **ONU Fleet & ACS Settings** — synced GenieACS devices, vendor profiles and task history.
2. **OLT Profile Line & Setup Guide** — OLT compatibility matrix and step-by-step
   provisioning instructions for VSOL GPON/EPON, C-Data GPON/EPON and manual /
   DHCP Option 43 setup.
3. **OLT TR-069 Auto-Scan** — compares the ONUs that are registered on the OLT with
   the devices that report to GenieACS.

## ACS inform URL

Set the ACS inform URL that ONUs must use:

| Variable | Required | Example | Notes |
| --- | --- | --- | --- |
| `GENIEACS_ACS_URL` | No | `https://acs.example.com/t/your-token` | Shown on the guide tab and the scan tab. `ACS_INFORM_URL` is accepted as a fallback name. |

The value is shown to the admin only. Do not put the ACS password in this project;
set the ACS username/password directly in the OLT profile as described in the guide.

## How the OLT TR-069 Auto-Scan works

- The endpoint is `POST /api/acs/olt-scan` (admin cookie required).
- It reads every ONU from the OLT through the existing OLT connection: the OLT
  bridge snapshot when `OLT_BRIDGE_URL` is set, or direct VSOL SNMP otherwise.
- It lists the devices from GenieACS in **live mode** (`GENIEACS_NBI_URL`).
  When GenieACS is in mock mode, the scan stops with an error because mock
  devices are not real subscribers.
- ONUs and ACS devices are matched by normalized serial number. A match is
  shown as **Reporting to ACS** with the last inform time and the reported
  `ManagementServer.URL` when GenieACS has that parameter.
- The scan is read-only. It does not change OLT, ONU or GenieACS settings.
