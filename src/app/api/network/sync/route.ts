import { NextResponse } from "next/server";
import { collectMonitoringSnapshot, persistMonitoringSnapshot } from "@/src/lib/network-monitor";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const snapshot = await collectMonitoringSnapshot();
    await persistMonitoringSnapshot(snapshot);
    return NextResponse.json({ success: true, capturedAt: snapshot.capturedAt });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Network synchronization failed." },
      { status: 500 },
    );
  }
}
