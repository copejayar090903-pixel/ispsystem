import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  testVsolOltBridgeConnection,
  testVsolOltConnection,
} from "@/src/lib/vsol-olt";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    if (getVsolOltBridgeConfig()) {
      await testVsolOltBridgeConnection();
      return NextResponse.json({ connected: true, source: "bridge" });
    }
    await testVsolOltConnection(getVsolOltConfig());
    return NextResponse.json({ connected: true, source: "server" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SNMP connection test failed.";
    return NextResponse.json({ connected: false, error: message }, { status: 503 });
  }
}
