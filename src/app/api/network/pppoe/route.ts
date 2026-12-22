import { NextResponse } from "next/server";
import { getActivePPPoESessions, getPPPoESecrets } from "@/src/lib/mikrotik";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const [secrets, sessions] = await Promise.all([
      getPPPoESecrets(),
      getActivePPPoESessions(),
    ]);
    const activeByUsername = new Map(
      sessions.map((session) => [
        session.name ?? session.user ?? "",
        {
          address: session.address ?? null,
          uptime: session.uptime ?? null,
          callerId: session["caller-id"] ?? null,
          bytesIn: Number(session["bytes-in"] ?? 0),
          bytesOut: Number(session["bytes-out"] ?? 0),
        },
      ]),
    );

    return NextResponse.json({
      totalAccounts: secrets.length,
      activeSessions: sessions.length,
      disconnectedSessions: Math.max(0, secrets.length - sessions.length),
      sessions: secrets.map((secret) => ({
        username: secret.name,
        profile: secret.profile ?? null,
        disabled: secret.disabled === "true",
        service: secret.service ?? "pppoe",
        active: activeByUsername.get(secret.name) ?? null,
      })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to collect PPPoE sessions." },
      { status: 503 },
    );
  }
}
