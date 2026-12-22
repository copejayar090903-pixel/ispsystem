import { NextResponse } from "next/server";
import { getInterfaceStats } from "@/src/lib/mikrotik";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const interfaces = await getInterfaceStats();
    return NextResponse.json({
      capturedAt: new Date().toISOString(),
      interfaces: interfaces
        .filter((iface) => iface.disabled === "false")
        .map((iface) => ({
          name: iface.name,
          type: iface.type,
          running: iface.running === "true",
          rxBytes: Number(iface["rx-byte"] ?? 0),
          txBytes: Number(iface["tx-byte"] ?? 0),
        })),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to read bandwidth counters." },
      { status: 503 },
    );
  }
}
