import "dotenv/config";
import { createServer } from "node:http";
import { getVsolOltConfig, readVsolOltSnapshot } from "@/src/lib/vsol-olt";

const port = 8787;
const allowedOrigins = readAllowedOrigins();
const oltConfig = getVsolOltConfig();

const server = createServer((request, response) => {
  void handleRequest(request, response).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Failed to read the VSOL OLT.";
    sendJson(response, 502, { error: message });
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`VSOL OLT local bridge listening on http://127.0.0.1:${port}`);
});

function readAllowedOrigins(): Set<string> {
  const configured = process.env.VSOL_OLT_ALLOWED_ORIGINS;
  if (!configured?.trim()) {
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
  const origin = request.headers.origin;
  if (!origin || !allowedOrigins.has(origin)) {
    const requestOrigin = origin ?? "(missing Origin header)";
    console.warn(
      `Rejected local OLT connector request from ${requestOrigin}. Check VSOL_OLT_ALLOWED_ORIGINS.`,
    );
    sendJson(response, 403, {
      error: `Origin ${requestOrigin} is not allowed. Add the exact site origin to VSOL_OLT_ALLOWED_ORIGINS and restart the connector.`,
    });
    return;
  }

  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
  response.setHeader("Access-Control-Max-Age", "600");
  response.setHeader("Vary", "Origin");
  response.setHeader("Cache-Control", "no-store");

  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }

  if (request.method !== "GET" || request.url !== "/snapshot") {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  const snapshot = await readVsolOltSnapshot(oltConfig);
  sendJson(response, 200, snapshot);
}

function sendJson(
  response: import("node:http").ServerResponse,
  status: number,
  value: unknown,
): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}
