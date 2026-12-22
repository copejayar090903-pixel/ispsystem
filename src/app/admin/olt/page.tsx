"use client";

import { Link2, RefreshCw, Signal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/src/components/admin/page-header";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { Select } from "@/src/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/src/components/ui/table";
import type { VsolOltSnapshot } from "@/src/lib/vsol-olt";

type CustomerReading = {
  customerId: string;
  accountNumber: string;
  fullName: string;
  pppoeUsername: string;
  customerMacAddress: string | null;
  pon: string | null;
  onuId: string | null;
  serial: string | null;
  mappingMethod: "pppoe_mac" | "manual" | null;
  macAddresses: string[];
  macMatchMessage: string | null;
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  readingStatus: "mapping_required" | "onu_not_found" | "partial" | "available";
};

type OltReadingsResponse = {
  olt: { online: boolean };
  readAt: string;
  totalCustomers: number;
  mappedCustomers: number;
  onuOptions: Array<{
    index: string;
    serial: string;
    pon: string | null;
    onuId: string | null;
  }>;
  macMatching: {
    activePppoeSessions: number;
    learnedMacLocations: number;
    matchedCustomers: number;
    message: string;
    error: string | null;
  };
  readings: CustomerReading[];
};

type MacMappingResponse = {
  mappedCount: number;
  eligibleCustomers: number;
  activePppoeSessions: number;
  learnedMacLocations: number;
  conflictCount: number;
  message: string;
};

type ConnectionStatus = "checking" | "connected" | "failed";
type ConnectionSource = "local" | "server" | "remote" | null;

const readingStatusLabel: Record<CustomerReading["readingStatus"], string> = {
  mapping_required: "MAC not matched",
  onu_not_found: "ONU not found",
  partial: "Partial reading",
  available: "Available",
};

async function fetchLocalOltSnapshot(): Promise<VsolOltSnapshot> {
  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:8787/snapshot", {
      cache: "no-store",
    });
  } catch {
    throw new Error(
      "The local OLT connector is not reachable. Start it on this computer with `npm run olt:bridge`.",
    );
  }

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error ?? "The local OLT connector could not read the OLT.");
  }
  return payload as VsolOltSnapshot;
}

export default function OltPage() {
  const [data, setData] = useState<OltReadingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mapping, setMapping] = useState(false);
  const [mappingResult, setMappingResult] = useState<MacMappingResponse | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("checking");
  const [connectionSource, setConnectionSource] = useState<ConnectionSource>(null);
  const [localSnapshot, setLocalSnapshot] = useState<VsolOltSnapshot | null>(null);
  const [assignmentTarget, setAssignmentTarget] = useState<CustomerReading | null>(null);
  const [selectedOnuIndex, setSelectedOnuIndex] = useState("");
  const [assigningSerial, setAssigningSerial] = useState(false);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [assignmentNotice, setAssignmentNotice] = useState<string | null>(null);

  const loadReadings = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConnectionStatus("checking");
    setConnectionSource(null);
    let connectionTestPassed = false;
    let localConnectorError: string | null = null;
    try {
      try {
        const snapshot = await fetchLocalOltSnapshot();
        setLocalSnapshot(snapshot);
        const response = await fetch("/api/olt/readings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(snapshot),
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Failed to process the local OLT readings.");
        }
        setData(payload);
        setConnectionStatus("connected");
        setConnectionSource("local");
        return;
      } catch (bridgeError) {
        setLocalSnapshot(null);
        localConnectorError =
          bridgeError instanceof Error
            ? bridgeError.message
            : "The local OLT connector could not be reached.";
      }

      const testResponse = await fetch("/api/olt/test", { cache: "no-store" });
      const testPayload = await testResponse.json();
      if (!testResponse.ok) {
        setConnectionStatus("failed");
        throw new Error(
          `${testPayload.error ?? "Could not connect to the VSOL OLT."} ${localConnectorError ?? ""}`.trim(),
        );
      }
      setConnectionStatus("connected");
      setConnectionSource(testPayload.source === "bridge" ? "remote" : "server");
      connectionTestPassed = true;

      const response = await fetch("/api/olt/readings", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to read the VSOL OLT.");
      }
      setData(payload);
    } catch (loadError) {
      if (!connectionTestPassed) setConnectionStatus("failed");
      setError(loadError instanceof Error ? loadError.message : "Failed to read the VSOL OLT.");
    } finally {
      setLoading(false);
    }
  }, []);

  const mapByMac = useCallback(async () => {
    setMapping(true);
    setError(null);
    setMappingResult(null);
    try {
      const testResponse = await fetch("/api/olt/test", { cache: "no-store" });
      const testPayload = await testResponse.json();
      if (!testResponse.ok) {
        setConnectionStatus("failed");
        throw new Error(testPayload.error ?? "Could not connect to the VSOL OLT.");
      }
      setConnectionStatus("connected");

      const response = await fetch("/api/olt/map", {
        method: "POST",
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to map customers by PPPoE MAC.");
      }
      setMappingResult(payload);
      await loadReadings();
    } catch (mappingError) {
      setError(
        mappingError instanceof Error
          ? mappingError.message
          : "Failed to map customers by PPPoE MAC.",
      );
    } finally {
      setMapping(false);
    }
  }, [loadReadings]);

  const openAssignDialog = (customer: CustomerReading) => {
    const currentOnu = data?.onuOptions.find(
      (onu) =>
        (onu.serial === customer.serial &&
          onu.pon === customer.pon &&
          onu.onuId === customer.onuId) ||
        (onu.serial === customer.serial && !customer.pon && !customer.onuId),
    );
    setAssignmentTarget(customer);
    setSelectedOnuIndex(currentOnu?.index ?? "");
    setAssignmentError(null);
    setAssignmentNotice(null);
  };

  const assignSerial = async () => {
    if (!assignmentTarget || !selectedOnuIndex) return;

    setAssigningSerial(true);
    setAssignmentError(null);
    setAssignmentNotice(null);
    try {
      const response = await fetch("/api/olt/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: assignmentTarget.customerId,
          onuIndex: selectedOnuIndex,
          ...(localSnapshot ? { snapshot: localSnapshot } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to assign ONU serial.");
      }

      setAssignmentTarget(null);
      setAssignmentNotice(
        `Assigned ONU serial ${payload.serial} to ${assignmentTarget.fullName}.`,
      );
      await loadReadings();
    } catch (assignError) {
      setAssignmentError(
        assignError instanceof Error ? assignError.message : "Failed to assign ONU serial.",
      );
    } finally {
      setAssigningSerial(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReadings(), 0);
    return () => window.clearTimeout(timer);
  }, [loadReadings]);

  return (
    <>
      <PageHeader
        title="VSOL OLT Readings"
        description="Live ONU Rx and Tx optical power for every customer."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void mapByMac()}
              disabled={loading || mapping}
            >
              <Link2 className="h-4 w-4" />
              {mapping ? "Matching MACs..." : "Match by PPPoE MAC"}
            </Button>
            <Button
              variant="outline"
              onClick={() => void loadReadings()}
              disabled={loading || mapping}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Test Connection & Refresh
            </Button>
          </>
        }
      />

      <section className="grid gap-4 md:grid-cols-3">
        <Metric
          label="OLT connection"
          value={connectionStatus === "connected" ? "Connected" : connectionStatus === "failed" ? "Failed" : "Testing"}
          detail={
            connectionSource === "local"
              ? "Local browser connector"
              : connectionSource === "remote"
                ? "InstaBox OLT bridge"
                : connectionSource === "server"
                  ? "Server-side SNMP"
                  : "SNMP v1/v2c"
          }
        />
        {data ? (
          <>
            <Metric label="Customer mappings" value={`${data.mappedCustomers} / ${data.totalCustomers}`} detail="Mapped records" />
            <Metric
              label="Last reading"
              value={new Date(data.readAt).toLocaleTimeString()}
              detail={new Date(data.readAt).toLocaleDateString()}
            />
          </>
        ) : null}
      </section>

      {error ? (
        <Card className="border-rose-200 dark:border-rose-900">
          <CardHeader>
            <CardTitle className="text-rose-700 dark:text-rose-300">OLT readings unavailable</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {assignmentNotice ? (
        <Card>
          <CardDescription className="p-5">{assignmentNotice}</CardDescription>
        </Card>
      ) : null}

      {assignmentError ? (
        <Card className="border-rose-200 dark:border-rose-900">
          <CardDescription className="p-5 text-rose-700 dark:text-rose-300">
            {assignmentError}
          </CardDescription>
        </Card>
      ) : null}

      {data && (data.macMatching.error || data.macMatching.matchedCustomers === 0) ? (
        <Card className={data.macMatching.error ? "border-amber-200 dark:border-amber-900" : ""}>
          <CardHeader>
            <CardTitle className={data.macMatching.error ? "text-amber-700 dark:text-amber-300" : ""}>
              {data.macMatching.error ? "MAC matching unavailable" : "No MAC matches"}
            </CardTitle>
            <CardDescription>{data.macMatching.message}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {mappingResult ? (
        <Card>
          <CardHeader>
            <CardTitle>MAC matching</CardTitle>
            <CardDescription>
              {mappingResult.message} Checked {mappingResult.eligibleCustomers} unmapped
              customers, {mappingResult.learnedMacLocations} learned MAC locations,
              and {mappingResult.activePppoeSessions} active PPPoE sessions.
              {mappingResult.conflictCount > 0
                ? ` Left ${mappingResult.conflictCount} customer mapping changes untouched.`
                : ""}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Signal className="h-5 w-5 text-blue-500" />
            Customer optical power
          </CardTitle>
          <CardDescription>
            Each refresh compares active MikroTik PPPoE MAC addresses with the
            VSOL learned-MAC table. Unique matches show live ONU readings even
            before the mapping is saved. {data?.onuOptions.length ?? 0} ONU
            serials are available to assign. Manual serial or PON/ONU mappings
            are also supported.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>PPPoE</TableHead>
                  <TableHead>MikroTik MAC</TableHead>
                  <TableHead>VSOL MAC address</TableHead>
                  <TableHead>PON</TableHead>
                  <TableHead>ONU ID / Serial</TableHead>
                  <TableHead>Rx power</TableHead>
                  <TableHead>Tx power</TableHead>
                  <TableHead>Reading</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !data ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center text-slate-500">
                      Connecting to the OLT...
                    </TableCell>
                  </TableRow>
                ) : data?.readings.length ? (
                  data.readings.map((row) => (
                    <TableRow key={row.customerId}>
                      <TableCell>
                        <div className="font-medium text-slate-950 dark:text-white">{row.fullName}</div>
                        <div className="text-xs text-slate-500">{row.accountNumber}</div>
                      </TableCell>
                      <TableCell>{row.pppoeUsername}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {row.customerMacAddress || "—"}
                      </TableCell>
                      <TableCell>
                        {row.macAddresses.length ? (
                          <div className="font-mono text-xs">
                            {row.macAddresses.slice(0, 2).map((mac) => (
                              <div key={mac}>{mac}</div>
                            ))}
                            {row.macAddresses.length > 2 ? (
                              <div className="text-slate-500">
                                +{row.macAddresses.length - 2} more
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>{row.pon || "—"}</TableCell>
                      <TableCell>
                        <div>{row.onuId || "—"}</div>
                        <div className="text-xs text-slate-500">{row.serial || "—"}</div>
                        {row.mappingMethod === "pppoe_mac" ? (
                          <div className="text-xs text-blue-600 dark:text-blue-400">
                            Matched by PPPoE MAC
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>{formatPower(row.rxPowerDbm)}</TableCell>
                      <TableCell>{formatPower(row.txPowerDbm)}</TableCell>
                      <TableCell>
                        <span className={statusClass(row.readingStatus)}>
                          {readingStatusLabel[row.readingStatus]}
                        </span>
                        {row.macMatchMessage ? (
                          <div className="mt-1 max-w-56 text-xs text-slate-500">
                            {row.macMatchMessage}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openAssignDialog(row)}
                          disabled={!data.onuOptions.length}
                        >
                          {row.serial ? "Change SN" : "Assign SN"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center text-slate-500">
                      {loading ? "Refreshing readings..." : "No customers found."}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {assignmentTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-onu-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAssignmentTarget(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-950">
            <h2 id="assign-onu-title" className="text-lg font-semibold">
              Assign ONU serial
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Select an ONU from the live OLT inventory for {assignmentTarget.fullName}.
            </p>
            <label className="mt-5 block space-y-2 text-sm font-medium">
              ONU serial number
              <Select
                value={selectedOnuIndex}
                onChange={(event) => setSelectedOnuIndex(event.target.value)}
              >
                <option value="">Select an ONU serial</option>
                {data?.onuOptions.map((onu) => (
                  <option key={onu.index} value={onu.index}>
                    {onu.serial} — PON {onu.pon ?? "?"}, ONU {onu.onuId ?? "?"}
                  </option>
                ))}
              </Select>
            </label>
            {assignmentError ? (
              <p className="mt-3 text-sm text-rose-600" role="alert">
                {assignmentError}
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setAssignmentTarget(null)}
                disabled={assigningSerial}
              >
                Cancel
              </Button>
              <Button
                onClick={() => void assignSerial()}
                disabled={!selectedOnuIndex || assigningSerial}
              >
                {assigningSerial ? "Assigning..." : "Assign serial"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 truncate text-xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{detail}</p>
    </Card>
  );
}

function formatPower(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} dBm`;
}

function statusClass(status: CustomerReading["readingStatus"]): string {
  if (status === "available") {
    return "rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300";
  }
  return "rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300";
}
