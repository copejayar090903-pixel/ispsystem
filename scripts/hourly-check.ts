/**
 * Hourly check script (runs on the Instabox machine every hour).
 *
 * 1. Expired clients: runs the same handler as GET /api/cron/due-date-check
 *    (marks overdue clients, throttles them with Expired-Profile, suspends
 *    clients past the grace period).
 * 2. System check: Supabase, MikroTik, VSOL OLT (SNMP), OLT bridge, GenieACS.
 *
 * Run from the project root:
 *   node --env-file=/path/to/hourly.env --import tsx scripts/hourly-check.ts
 */
import { NextRequest } from "next/server";
import { GET as dueDateCheck } from "../src/app/api/cron/due-date-check/route";
import { createSupabaseServerClient } from "../src/lib/supabase";
import { getRouterIdentity, getSystemResource } from "../src/lib/mikrotik";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  readVsolPonTransceivers,
} from "../src/lib/vsol-olt";
import { checkAcsConnection } from "../src/lib/genieacs";
import { writeLog } from "../src/lib/activity-log";

type CheckResult = { name: string; ok: boolean; detail: string };

function stamp() {
  return new Date().toISOString();
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runExpiredClientsCheck(): Promise<CheckResult> {
  const secret = process.env.CRON_SECRET ?? "";
  const request = new NextRequest("http://localhost/api/cron/due-date-check", {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });
  const response = await dueDateCheck(request);
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      name: "expired-clients",
      ok: false,
      detail: String(body.error ?? `HTTP ${response.status}`),
    };
  }
  const errorCount = Number(body.errorCount ?? 0);
  return {
    name: "expired-clients",
    ok: errorCount === 0,
    detail: `evaluated=${Number(body.evaluated ?? 0)} overdue=${Number(body.overdue ?? 0)} suspended=${Number(body.suspended ?? 0)} skipped=${Number(body.skipped ?? 0)} errors=${errorCount}`,
  };
}

async function runSystemChecks(): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  // Supabase
  try {
    const supabase = createSupabaseServerClient();
    const { count, error } = await withTimeout(
      Promise.resolve(supabase.from("customers").select("id", { count: "exact", head: true })),
      15000,
      "Supabase",
    );
    results.push(
      error
        ? { name: "supabase", ok: false, detail: error.message }
        : { name: "supabase", ok: true, detail: `${count ?? 0} customers` },
    );
  } catch (error) {
    results.push({
      name: "supabase",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  // MikroTik
  try {
    const [identity, resource] = await withTimeout(
      Promise.all([getRouterIdentity(), getSystemResource()]),
      30000,
      "MikroTik",
    );
    const cpu = resource["cpu-load"] ?? "?";
    results.push({
      name: "mikrotik",
      ok: true,
      detail: `${identity.name ?? "router"} uptime=${resource.uptime ?? "?"} cpu=${cpu}% free-mem=${resource["free-memory"] ?? "?"}/${resource["total-memory"] ?? "?"}`,
    });
  } catch (error) {
    results.push({
      name: "mikrotik",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  // VSOL OLT (direct SNMP PON TX power)
  try {
    const config = getVsolOltConfig();
    const transceivers = await withTimeout(
      readVsolPonTransceivers(config),
      30000,
      "OLT SNMP",
    );
    const power = transceivers
      .map((t) => `PON ${t.pon} TX ${t.txPowerDbm === null ? "n/a" : `${t.txPowerDbm.toFixed(2)} dBm`}`)
      .join(", ");
    results.push({
      name: "olt",
      ok: transceivers.length > 0,
      detail: transceivers.length > 0 ? power : "no PON transceiver data",
    });
  } catch (error) {
    results.push({
      name: "olt",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  // OLT bridge reachability
  try {
    const bridge = getVsolOltBridgeConfig();
    if (!bridge) {
      results.push({ name: "olt-bridge", ok: false, detail: "OLT_BRIDGE_URL is not set" });
    } else {
      const response = await fetch(bridge.url, {
        signal: AbortSignal.timeout(10000),
      }).catch(async () => {
        // Some bridges reject the bare URL; any HTTP answer still proves reachability.
        return await fetch(`${bridge.url}/snapshot`, {
          signal: AbortSignal.timeout(15000),
        });
      });
      results.push({
        name: "olt-bridge",
        ok: true,
        detail: `${new URL(bridge.url).host} HTTP ${response.status}`,
      });
    }
  } catch (error) {
    results.push({
      name: "olt-bridge",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  // GenieACS NBI
  try {
    const acs = await withTimeout(checkAcsConnection(), 20000, "GenieACS");
    results.push({
      name: "genieacs",
      ok: acs.state === "connected" || acs.state === "mock",
      detail: `${acs.state}: ${acs.message}`,
    });
  } catch (error) {
    results.push({
      name: "genieacs",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  return results;
}

async function main() {
  console.log(`[HourlyCheck ${stamp()}] Start`);

  const checks: CheckResult[] = [];

  try {
    const expired = await withTimeout(runExpiredClientsCheck(), 180000, "Expired clients check");
    checks.push(expired);
    console.log(`[HourlyCheck] ${expired.ok ? "OK" : "FAIL"} ${expired.name}: ${expired.detail}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    checks.push({ name: "expired-clients", ok: false, detail });
    console.log(`[HourlyCheck] FAIL expired-clients: ${detail}`);
  }

  const systemChecks = await runSystemChecks();
  for (const check of systemChecks) {
    checks.push(check);
    console.log(`[HourlyCheck] ${check.ok ? "OK" : "FAIL"} ${check.name}: ${check.detail}`);
  }

  const failed = checks.filter((c) => !c.ok);
  const summary = checks
    .map((c) => `${c.name}=${c.ok ? "ok" : "fail"} (${c.detail})`)
    .join("; ");

  await writeLog({
    event_type: "system",
    description: `Hourly Instabox check: ${failed.length === 0 ? "all checks OK" : `${failed.length} check(s) failed`}. ${summary}`.slice(0, 2000),
    metadata: { source: "instabox-hourly-check", checks },
  });

  console.log(`[HourlyCheck ${stamp()}] Done: ${failed.length} failed`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error("[HourlyCheck] Fatal:", error);
  process.exitCode = 1;
});
