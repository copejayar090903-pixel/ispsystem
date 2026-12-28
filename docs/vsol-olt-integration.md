# Read customer optical power from the VSOL OLT

The admin OLT page reads ONU Rx and Tx optical power over SNMP and can match
customers by active PPPoE MAC, ONU serial, or PON and ONU ID.

Prerequisites: enabled read-only SNMP and access to the Supabase SQL editor.
For a Vercel deployment, run the local connector on a computer that can reach
the OLT over the management network.

## Configure the OLT connection

The OLT management address must be reachable from the ISP system server, or
from the computer running the local connector.
Use a read-only SNMP community and keep it in that machine's environment.
Do not expose the community in browser code or commit it to the repository.

Add the required values to the `.env` file on the machine that will read SNMP.
Replace both
placeholders with your OLT address and read-only community:

```dotenv
VSOL_OLT_HOST=OLT-IP-ADDRESS
VSOL_OLT_SNMP_COMMUNITY=READ-ONLY-COMMUNITY
```

Configure optional values only when the OLT requires different SNMP settings:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `VSOL_OLT_HOST` | Yes | Not set | OLT IP address or hostname, without a URL scheme. |
| `VSOL_OLT_SNMP_COMMUNITY` | Yes | Not set | Read-only SNMP community string. |
| `VSOL_OLT_SNMP_VERSION` | No | `2c` | `1` or `2c`. |
| `VSOL_OLT_SNMP_PORT` | No | `161` | SNMP UDP port. |
| `VSOL_OLT_POWER_SCALE` | No | `0.1` | Multiplier for raw integer power values. Values containing `dBm` are parsed directly. |
| `VSOL_OLT_SERIAL_OID` | No | VSOL GPON serial OID | Serial-number table OID. |
| `VSOL_OLT_RX_POWER_OID` | No | VSOL GPON Rx OID | ONU receive-power table OID. |
| `VSOL_OLT_TX_POWER_OID` | No | VSOL GPON Tx OID | ONU transmit-power table OID. |
| `VSOL_OLT_DISTANCE_OID` | No | VSOL GPON RTT distance OID | ONU distance table OID, in meters. |
| `VSOL_OLT_PON_TRANSCEIVER_OID` | No | VSOL PON transceiver table | PON port temperature, voltage, bias and transmit power table. |
| `VSOL_OLT_LAN_MAC_TABLE_ROOT` | No | VSOL GPON learned-MAC table root | Parent OID containing learned LAN MAC entries and ONU locations. |

The default VSOL GPON OIDs are:

| Reading | OID |
| --- | --- |
| ONU serial | `1.3.6.1.4.1.37950.1.1.6.1.1.2.1.5` |
| ONU Tx power | `1.3.6.1.4.1.37950.1.1.6.1.1.3.1.6` |
| ONU Rx power | `1.3.6.1.4.1.37950.1.1.6.1.1.3.1.7` |
| ONU distance | `1.3.6.1.4.1.37950.1.1.6.1.1.12.1.3` |
| PON transceiver (temperature, voltage, bias, Tx power) | `1.3.6.1.4.1.37950.1.1.5.10.13.1.1` |

Complete these steps before opening the readings page:

1. In the Supabase SQL editor, run the
   [customer mapping migration](../supabase/migrations/002_vsol_olt_customer_mapping.sql).
2. Restart the application after updating `.env`.

## Use OLT readings from Vercel

Vercel cannot directly reach a private OLT IP on your ISP network, and a web
browser cannot send SNMP/UDP packets. The local connector reads SNMP on your
computer and sends the read-only snapshot to the app's readings API. The SNMP
community remains on your computer.

1. On the computer where you open the admin page, configure `VSOL_OLT_HOST`
   and `VSOL_OLT_SNMP_COMMUNITY` in a local `.env` file. Use the private OLT IP
   and the read-only SNMP community. Do not commit this file.
2. Set `VSOL_OLT_ALLOWED_ORIGINS` in that `.env` to the exact deployed app
   origin, for example `https://isp-system.example.com`. Add additional
   origins as a comma-separated list if needed; do not use `*`.
3. From the project folder on that same computer, run `npm run olt:bridge`.
   Keep the process running while using OLT Readings. It listens only on
   `127.0.0.1` and only serves requests from the configured app origins.
4. Open OLT Readings in a browser on that computer and refresh. The browser
   may ask permission to access a local-network resource; allow it for the
   app. The connection card identifies whether readings came from the local
   connector or server-side SNMP.

The computer running the browser must itself have a network route to the OLT.
The app's Vercel deployment still needs its normal Supabase configuration.
The connector supports live readings; customer mapping/assignment actions
that write to the database still require the app server to reach the OLT.

## Use a hosted OLT bridge

You can also run the connector on a computer that is always on, such as an InstaBox cloud machine, and let the app server call it. The connector can join the private ZeroTier network that reaches the OLT.

Set these values in the app server environment (for example Vercel):

```dotenv
OLT_BRIDGE_URL=https://bridge-host.example
OLT_BRIDGE_TOKEN=THE-SAME-SECRET-AS-THE-BRIDGE
```

The bridge accepts the token from `OLT_BRIDGE_TOKEN` in its own environment. When `OLT_BRIDGE_URL` is set, the server OLT routes (`/api/olt/test`, `/api/olt/readings`, `/api/olt/map`, `/api/olt/assign`) read the OLT through the bridge. The browser still tries the local connector on `127.0.0.1:8787` first.

## Map customers to ONUs

Each OLT readings refresh compares active MikroTik PPPoE caller-IDs with
learned LAN MAC entries from the OLT. Unique matches provide readings without
requiring a saved mapping. The **Match by PPPoE MAC** button saves those unique
matches and does not replace existing customer mappings. The optical-power
table displays the live MikroTik MAC beside the MAC addresses learned by the
VSOL for each matched ONU. For an unmatched customer, the row explains whether
there is no active PPPoE MAC, the MAC is absent from the VSOL table, or the
OLT did not return a corresponding optical reading. The page also loads the
ONU serial-number inventory from the OLT.

1. Open **OLT Readings**. The page tests the connection and compares the MAC
   addresses when it refreshes.
2. Select **Match by PPPoE MAC** to save unique matches to customer records.
3. For customers with no unique MAC match, enter the ONU serial number or
   both the PON number and ONU ID in the customer editor.
4. To assign a serial from the OLT inventory, select **Assign SN** on the
   customer's row, choose the ONU serial and location, then select
   **Assign serial**. The assignment saves the serial, PON, and ONU ID on the
   customer record and rejects an ONU already assigned to another customer.

Automatic matching requires an active PPPoE session and a firmware-supported
OLT learned-MAC table. The default table root is
`1.3.6.1.4.1.37950.1.1.5.10.3.12.1.1`, which may not be available on every
VSOL GPON model or firmware. Set `VSOL_OLT_LAN_MAC_TABLE_ROOT` when your OLT
uses a different table. A missing table or ambiguous MAC is not auto-mapped.

## Diagnose connection errors

The API reports a configuration, database, or SNMP error instead of returning
empty readings. For server-side SNMP, confirm UDP port 161 is allowed from the
application server to the OLT and that the server IP is permitted as an SNMP
manager. For local SNMP, confirm the connector is running on the computer
opening the page, the app origin is listed exactly in
`VSOL_OLT_ALLOWED_ORIGINS`, and that computer can reach the OLT. In either
case, check that SNMP is enabled, the read-only community and version are
correct, and the configured OIDs match the OLT firmware. If the OLT connection
succeeds but MAC matching finds no learned locations, confirm the learned-MAC
table OID and firmware support; you can still map customers by ONU serial or
PON and ONU ID.
