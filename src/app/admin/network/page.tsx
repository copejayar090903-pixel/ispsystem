"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw, Router, Signal } from "lucide-react";
import { PageHeader } from "@/src/components/admin/page-header";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/src/components/ui/card";
import { Badge } from "@/src/components/ui/badge";

type Health = {
  capturedAt: string;
  router: "online" | "offline";
  olt: "online" | "offline" | "not_configured";
  healthy: boolean;
};

type AlertRow = {
  id: string;
  alert_type: string;
  severity: "info" | "warning" | "critical";
  description: string;
  status: "open" | "acknowledged" | "resolved";
  created_at: string;
};

export default function NetworkOverviewPage() {
  const [health, setHealth] = useState<Health | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthResponse, alertsResponse] = await Promise.all([
        fetch("/api/network/health", { cache: "no-store" }),
        fetch("/api/network/alerts?status=open", { cache: "no-store" }),
      ]);
      const healthPayload = await healthResponse.json();
      const alertsPayload = await alertsResponse.json();
      if (!healthResponse.ok) throw new Error(healthPayload.error ?? "Failed to load network health.");
      if (!alertsResponse.ok && !alertsPayload.migrationRequired) {
        throw new Error(alertsPayload.error ?? "Failed to load network alerts.");
      }
      if (alertsPayload.migrationRequired) {
        setError(
          `Supabase migration required: apply ${alertsPayload.migrationRequired}, then refresh this page.`,
        );
      }
      setHealth(healthPayload);
      setAlerts(alertsPayload.alerts ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load network monitoring.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const acknowledge = async (id: string) => {
    const response = await fetch("/api/network/alerts/acknowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    });
    if (response.ok) void load();
  };

  return (
    <>
      <PageHeader
        title="Network Monitoring"
        description="Live status from the MikroTik router and VSOL OLT."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
      />

      {error && (
        <Card className="mb-6 border-rose-200">
          <CardContent className="py-4 text-sm text-rose-700">{error}</CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Router className="h-4 w-4" /> MikroTik
            </CardTitle>
            <CardDescription>RouterOS API connectivity</CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant={health?.router === "online" ? "success" : "danger"}>
              {health?.router === "online" ? "Online" : loading ? "Checking" : "Offline"}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Signal className="h-4 w-4" /> VSOL OLT
            </CardTitle>
            <CardDescription>SNMP connectivity</CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant={health?.olt === "online" ? "success" : "muted"}>
              {health?.olt === "online"
                ? "Online"
                : health?.olt === "not_configured"
                  ? "Not configured"
                  : loading
                    ? "Checking"
                    : "Offline"}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4" /> Worker
            </CardTitle>
            <CardDescription>Last successful health collection</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {health ? new Date(health.capturedAt).toLocaleString() : "No reading yet"}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Open Network Alerts</CardTitle>
          <CardDescription>Only verified device and worker events are shown.</CardDescription>
        </CardHeader>
        <CardContent>
          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open network alerts.</p>
          ) : (
            <div className="space-y-3">
              {alerts.map((alert) => (
                <div key={alert.id} className="flex items-start justify-between rounded-lg border p-3">
                  <div>
                    <p className="font-medium">{alert.alert_type}</p>
                    <p className="text-sm text-muted-foreground">{alert.description}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void acknowledge(alert.id)}>
                    Acknowledge
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
