import "dotenv/config";
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import {
  getVsolOltConfig,
  readVsolOltSnapshot,
  testVsolOltConnection,
} from "@/src/lib/vsol-olt";

const port = Number(process.env.OLT_BRIDGE_PORT ?? 8787);
const bindHost = process.env.OLT_BRIDGE_HOST?.trim() || "127.0.0.1";
const bridgeToken = process.env.OLT_BRIDGE_TOKEN?.trim() || null;
const allowedOrigins = readAllowedOrigins();
const oltConfig = getVsolOltConfig();
let snapshotInFlight: Promise<Awaited<ReturnType<typeof readVsolOltSnapshot>>> | null = null;

const server = createServer((request, response) => {
  void handleRequest(request, response).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Failed to read the VSOL OLT.";
    sendJson(response, 502, { error: message });
  });
});

server.listen(port, bindHost, () => {
  console.log(`VSOL OLT local bridge listening on http://${bindHost}:${port}`);
});

function readAllowedOrigins(): Set<string> {
  const configured = process.env.VSOL_OLT_ALLOWED_ORIGINS;
  if (!configured?.trim()) {
    if (bridgeToken) return new Set();
    throw new Error(
      "Set VSOL_OLT_ALLOWED_ORIGINS to the exact origin(s) of the ISP system app.",
    );
  }

  return new Set(
    configured.split(",").map((value) => {
      const origin = value.trim();
      const parsed = new URL(origin);
      if (
        parsed.username ||
        parsed.password ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash ||
        !["http:", "https:"].includes(parsed.protocol)
      ) {
        throw new Error(`Invalid app origin in VSOL_OLT_ALLOWED_ORIGINS: ${origin}`);
      }
      return parsed.origin;
    }),
  );
}

async function handleRequest(
  request: import("node:http").IncomingMessage,
  response: import("node:http").ServerResponse,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");

  const requestUrl = new URL(request.url ?? "/", "http://localhost");
  const providedToken = request.headers["x-olt-bridge-token"];
  const authorization = request.headers.authorization;
  const bearerToken =
    typeof authorization === "string" &&
    authorization.toLowerCase().startsWith("bearer ")
      ? authorization.slice(7).trim()
      : null;
  const queryToken = requestUrl.searchParams.get("token");
  const tokenAuthorized =
    bridgeToken !== null &&
    ((typeof providedToken === "string" &&
      safeTokenEqual(providedToken, bridgeToken)) ||
      (bearerToken !== null && safeTokenEqual(bearerToken, bridgeToken)) ||
      (queryToken !== null && safeTokenEqual(queryToken, bridgeToken)));

  if (!tokenAuthorized) {
    const origin = request.headers.origin;
    const loopbackAuthorized =
      !origin &&
      isLoopbackAddress(request.socket.remoteAddress);

    if (!loopbackAuthorized && (!origin || !allowedOrigins.has(origin))) {
      const requestOrigin = origin ?? "(missing Origin header)";
      console.warn(
        `Rejected local OLT connector request from ${requestOrigin}. Check VSOL_OLT_ALLOWED_ORIGINS.`,
      );
      sendJson(response, 403, {
        error: `Origin ${requestOrigin} is not allowed. Add the exact site origin to VSOL_OLT_ALLOWED_ORIGINS and restart the connector.`,
      });
      return;
    }

    if (origin) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type");
      response.setHeader("Access-Control-Allow-Private-Network", "true");
      response.setHeader("Access-Control-Max-Age", "600");
      response.setHeader("Vary", "Origin");
    }

    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
  }

  if (request.method !== "GET") {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  if (requestUrl.pathname === "/test") {
    await testVsolOltConnection(oltConfig);
    sendJson(response, 200, { ok: true });
    return;
  }

  if (requestUrl.pathname !== "/snapshot") {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  // Share one snapshot between concurrent callers so the OLT never gets
  // several SNMP walks at the same time.
  if (!snapshotInFlight) {
    snapshotInFlight = readVsolOltSnapshot(oltConfig).finally(() => {
      snapshotInFlight = null;
    });
  }
  const snapshot = await snapshotInFlight;
  sendJson(response, 200, snapshot);
}

function safeTokenEqual(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1";
}

function sendJson(
  response: import("node:http").ServerResponse,
  status: number,
  value: unknown,
): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}
