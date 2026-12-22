import { NextResponse } from "next/server";
import { getVsolOltConfig, readVsolOltSnapshot, testVsolOltConnection } from "@/src/lib/vsol-olt";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const config = getVsolOltConfig();
    await testVsolOltConnection(config);
    const snapshot = await readVsolOltSnapshot(config);
    return NextResponse.json({
      connected: true,
      readAt: snapshot.capturedAt,
      registeredOnus: snapshot.onus.length,
      onlineOnus: null,
      offlineOnus: null,
      onus: snapshot.onus,
      macLocationsError: snapshot.macLocationsError,
    });
  } catch (error) {
    return NextResponse.json(
      { connected: false, error: error instanceof Error ? error.message : "OLT unavailable." },
      { status: 503 },
    );
  }
}
