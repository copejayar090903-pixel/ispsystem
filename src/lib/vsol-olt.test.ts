import assert from "node:assert/strict";
import test from "node:test";
import {
  getVsolMacAddressesForOnu,
  getPppoeMacForCustomer,
  matchCustomersByPppoeMac,
  matchOnuForCustomer,
  normalizeMacAddress,
  parseDistanceMeters,
  parseOpticalPowerDbm,
  parsePonTransceivers,
  parseVsolOltSnapshot,
  parseVsolLanMacLocations,
  type OltOnu,
} from "@/src/lib/vsol-olt";

const onus: OltOnu[] = [
  {
    index: "1.4",
    serial: "VSOL:ABCD1234",
    pon: "1",
    onuId: "4",
    rxPowerDbm: -21.4,
    txPowerDbm: 2.1,
    distanceM: 1250,
  },
  {
    index: "1.5",
    serial: "VSOL:EFGH5678",
    pon: "1",
    onuId: "5",
    rxPowerDbm: -22.1,
    txPowerDbm: 2.3,
    distanceM: null,
  },
];

test("matches an ONU by serial number regardless of punctuation", () => {
  const match = matchOnuForCustomer(
    { olt_pon: "1", olt_onu_id: "99", olt_onu_serial: "vsol-abcd1234" },
    onus,
  );

  assert.equal(match?.onuId, "4");
});

test("falls back to the PON and ONU ID mapping", () => {
  const match = matchOnuForCustomer(
    { olt_pon: "1", olt_onu_id: "5", olt_onu_serial: null },
    onus,
  );

  assert.equal(match?.serial, "VSOL:EFGH5678");
});

test("returns no match when the customer has no usable mapping", () => {
  const match = matchOnuForCustomer(
    { olt_pon: null, olt_onu_id: null, olt_onu_serial: null },
    onus,
  );

  assert.equal(match, null);
});

test("normalizes PPPoE caller-id MAC addresses", () => {
  assert.equal(
    normalizeMacAddress("aa:bb:cc:dd:ee:ff;ether1"),
    "AA:BB:CC:DD:EE:FF",
  );
  assert.equal(normalizeMacAddress("not-a-mac"), null);
});

test("gets a customer MAC from the matching active PPPoE session", () => {
  assert.equal(
    getPppoeMacForCustomer("subscriber-23", [
      { user: "SUBSCRIBER-23", "caller-id": "d8:42:f7:83:ff:6a" },
    ]),
    "D8:42:F7:83:FF:6A",
  );
  assert.equal(getPppoeMacForCustomer("subscriber-23", []), null);
});

test("parses VSOL optical power strings and scaled integer readings", () => {
  assert.equal(parseOpticalPowerDbm("-20.81(dBm)", 0.1), -20.81);
  assert.equal(parseOpticalPowerDbm("0.03 mW (-20.81 dBm)", 0.1), -20.81);
  assert.equal(parseOpticalPowerDbm("2.69 dBm", 0.1), 2.69);
  assert.equal(parseOpticalPowerDbm("208", 0.1), 20.8);
  assert.equal(parseOpticalPowerDbm("not available", 0.1), null);
});

test("parses VSOL ONU distance in meters and ignores zero", () => {
  assert.equal(parseDistanceMeters("1250"), 1250);
  assert.equal(parseDistanceMeters("0"), null);
  assert.equal(parseDistanceMeters("not available"), null);
  assert.equal(parseDistanceMeters(null), null);
});

test("parses PON transceiver temperature, voltage, bias and transmit power", () => {
  // Keys are the OID part after the transceiver table root (column.pon).
  const entries = new Map([
    ["1.1", "1"],
    ["2.1", "36.738"],
    ["3.1", "3.362"],
    ["4.1", "7.632"],
    ["5.1", "7.648"],
    ["2.2", "0"],
  ]);

  const rows = parsePonTransceivers(entries);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    pon: "1",
    temperatureC: 36.738,
    voltageV: 3.362,
    biasMa: 7.632,
    txPowerDbm: 7.648,
  });
});

test("validates and normalizes a local OLT snapshot", () => {
  const snapshot = parseVsolOltSnapshot({
    capturedAt: "2026-12-12T10:00:00.000Z",
    onus: [onus[0]],
    macLocations: [["aa-bb-cc-dd-ee-ff", [{ pon: "1", onuId: "4" }]]],
    macLocationsError: null,
  });

  assert.deepEqual(snapshot.macLocations, [
    ["AA:BB:CC:DD:EE:FF", [{ pon: "1", onuId: "4" }]],
  ]);
  assert.equal(snapshot.onus[0].serial, "VSOL:ABCD1234");
});

test("rejects malformed or oversized local OLT snapshots", () => {
  assert.throws(
    () =>
      parseVsolOltSnapshot({
        capturedAt: "invalid",
        onus: [],
        macLocations: [],
        macLocationsError: null,
      }),
    /invalid snapshot/i,
  );
  assert.throws(
    () =>
      parseVsolOltSnapshot({
        capturedAt: new Date().toISOString(),
        onus: [{ ...onus[0], rxPowerDbm: "bad" }],
        macLocations: [],
        macLocationsError: null,
      }),
    /invalid onu entry/i,
  );
});

test("reads GPON ONU location from a learned MAC table sibling column", () => {
  const root = "1.3.6.1.4.1.37950.1.1.5.10.3.12.1.1";
  const entries = new Map([
    [`${root}.5.170.187.204.221.238.255`, "GPON0/1:4"],
    [`${root}.6.170.187.204.221.238.255`, "Hex-STRING: AA BB CC DD EE FF"],
    [`${root}.5.0.17.34.51.68.85`, "0/2:5"],
    [`${root}.3.1`, "ca:cb:df:a2:9c:1e"],
    [`${root}.4.1`, "1:14"],
  ]);

  const locations = parseVsolLanMacLocations(root, entries);

  assert.deepEqual(locations.get("AA:BB:CC:DD:EE:FF"), [
    { pon: "1", onuId: "4" },
  ]);
  assert.deepEqual(locations.get("00:11:22:33:44:55"), [
    { pon: "2", onuId: "5" },
  ]);
  assert.deepEqual(locations.get("CA:CB:DF:A2:9C:1E"), [
    { pon: "1", onuId: "14" },
  ]);
});

test("matches the customer-tab MAC to its VSOL PON and ONU row", () => {
  const root = "1.3.6.1.4.1.37950.1.1.5.10.3.12.1.1";
  const locations = parseVsolLanMacLocations(
    root,
    new Map([
      [`${root}.3.1`, "d8:42:f7:83:ff:6a"],
      [`${root}.4.1`, "1:23"],
    ]),
  );
  const customerOnu: OltOnu = {
    index: "1.23",
    serial: "VSOL:ONU23",
    pon: "1",
    onuId: "23",
    rxPowerDbm: -20.5,
    txPowerDbm: 2.4,
    distanceM: null,
  };
  const matches = matchCustomersByPppoeMac(
    [{
      id: "customer-23",
      pppoe_username: "subscriber-23",
      olt_pon: null,
      olt_onu_id: null,
      olt_onu_serial: null,
    }],
    [{ name: "subscriber-23", "caller-id": "d8:42:f7:83:ff:6a" }],
    [customerOnu],
    locations,
  );

  assert.equal(matches.get("customer-23")?.onu.onuId, "23");
  assert.equal(matches.get("customer-23")?.macAddress, "D8:42:F7:83:FF:6A");
  assert.deepEqual(getVsolMacAddressesForOnu(customerOnu, locations), [
    "D8:42:F7:83:FF:6A",
  ]);
});

test("maps a unique active PPPoE MAC to its ONU and rejects ambiguity", () => {
  const customers = [
    {
      id: "customer-1",
      pppoe_username: "subscriber-1",
      olt_pon: null,
      olt_onu_id: null,
      olt_onu_serial: null,
    },
  ];
  const sessions = [
    { name: "subscriber-1", "caller-id": "AA:BB:CC:DD:EE:FF;ether1" },
  ];
  const locations = new Map([
    ["AA:BB:CC:DD:EE:FF", [{ pon: "1", onuId: "4" }]],
  ]);

  assert.equal(
    matchCustomersByPppoeMac(customers, sessions, onus, locations)
      .get("customer-1")?.onu.onuId,
    "4",
  );
  assert.equal(
    matchCustomersByPppoeMac(customers, sessions, onus, locations)
      .get("customer-1")?.macAddress,
    "AA:BB:CC:DD:EE:FF",
  );

  locations.set("AA:BB:CC:DD:EE:FF", [
    { pon: "1", onuId: "4" },
    { pon: "1", onuId: "5" },
  ]);
  assert.equal(
    matchCustomersByPppoeMac(customers, sessions, onus, locations).size,
    0,
  );
});

test("lists all MAC addresses learned on a manually mapped ONU", () => {
  const locations = new Map([
    ["AA:BB:CC:DD:EE:FF", [{ pon: "1", onuId: "4" }]],
    ["00:11:22:33:44:55", [{ pon: "1", onuId: "4" }]],
    ["12:34:56:78:9A:BC", [{ pon: "1", onuId: "5" }]],
  ]);

  assert.deepEqual(getVsolMacAddressesForOnu(onus[0], locations), [
    "00:11:22:33:44:55",
    "AA:BB:CC:DD:EE:FF",
  ]);
});
