import { NextResponse } from "next/server";
import { getVsolOltConfig, testVsolOltConnection } from "@/src/lib/vsol-olt";

export const runtime = "nodejs";

export async function GET() {
  try {
    await testVsolOltConnection(getVsolOltConfig());
    return NextResponse.json({ connected: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SNMP connection test failed.";
    return NextResponse.json({ connected: false, error: message }, { status: 503 });
  }
}
