import { NextResponse } from "next/server";
import {
  getActivePPPoESessions,
  getInterfaceStats,
  getRouterIdentity,
  getSystemResource,
} from "@/src/lib/mikrotik";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const [identity, resource, sessions, interfaces] = await Promise.all([
      getRouterIdentity(),
      getSystemResource(),
      getActivePPPoESessions(),
      getInterfaceStats(),
    ]);

    const freeMemory = Number(resource["free-memory"] ?? 0);
    const totalMemory = Number(resource["total-memory"] ?? 0);

    return NextResponse.json({
      connected: true,
      identity,
      resource,
      activePppoeSessions: sessions.length,
      interfaces: interfaces.filter((iface) => iface.disabled === "false"),
      memory: {
        freeBytes: freeMemory,
        totalBytes: totalMemory,
        usedPercent: totalMemory > 0 ? Math.round(((totalMemory - freeMemory) / totalMemory) * 100) : null,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { connected: false, error: error instanceof Error ? error.message : "Router unavailable." },
      { status: 503 },
    );
  }
}
