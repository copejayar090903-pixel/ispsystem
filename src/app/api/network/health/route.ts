import { NextResponse } from "next/server";
import { collectMonitoringSnapshot } from "@/src/lib/network-monitor";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const snapshot = await collectMonitoringSnapshot();
    return NextResponse.json({
      worker: "network-monitor",
      capturedAt: snapshot.capturedAt,
      router: snapshot.router.status,
      olt: snapshot.olt.status,
      healthy: snapshot.router.status === "online" || snapshot.olt.status === "online",
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Network health check failed." },
      { status: 500 },
    );
  }
}
