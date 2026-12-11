# Read customer optical power from the VSOL OLT

The admin OLT page reads ONU Rx and Tx optical power over SNMP and can match
customers by active PPPoE MAC, ONU serial, or PON and ONU ID.

Prerequisites: server-side network access to the OLT, enabled read-only SNMP,
and access to the Supabase SQL editor.

## Configure the OLT connection

The OLT management address must be reachable from the ISP system server.
Use a read-only SNMP community and keep it in the server environment.
Do not expose the community in browser code or commit it to the repository.

Add the required values to the server's `.env` file. Replace both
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
| `VSOL_OLT_LAN_MAC_TABLE_ROOT` | No | VSOL GPON learned-MAC table root | Parent OID containing learned LAN MAC entries and ONU locations. |

The default VSOL GPON OIDs are:

| Reading | OID |
| --- | --- |
| ONU serial | `1.3.6.1.4.1.37950.1.1.6.1.1.2.1.5` |
| ONU Tx power | `1.3.6.1.4.1.37950.1.1.6.1.1.3.1.6` |
| ONU Rx power | `1.3.6.1.4.1.37950.1.1.6.1.1.3.1.7` |

Complete these steps before opening the readings page:

1. In the Supabase SQL editor, run the
   [customer mapping migration](../supabase/migrations/002_vsol_olt_customer_mapping.sql).
2. Restart the application after updating `.env`.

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
empty readings. Confirm UDP port 161 is allowed from the application server
to the OLT, the server's IP is allowed as an SNMP manager on the OLT, SNMP is
enabled, the read-only community and version are correct, and the configured
OIDs match the OLT firmware. If the OLT connection succeeds but MAC matching
finds no learned locations, confirm the learned-MAC table OID and firmware
support; you can still map customers by ONU serial or PON and ONU ID.
