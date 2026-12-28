import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { RouterOSAPI } from "node-routeros";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const conn = new RouterOSAPI({
    host: process.env.MIKROTIK_HOST || "",
    user: process.env.MIKROTIK_USER || "",
    password: process.env.MIKROTIK_PASS || "",
    port: Number(process.env.MIKROTIK_PORT ?? 8728),
    timeout: 10,
  });

  // Attach error listener to prevent uncaught exceptions from background socket events
  conn.on("error", (error) => {
    console.error("[RouterOS API Test Route Error]:", error);
  });

  try {
    await conn.connect();

    const identity = await conn.write("/system/identity/print");
    const active = await conn.write("/ppp/active/print");

    await conn.close();

    return NextResponse.json({
      success: true,
      message: "Connected to MikroTik successfully.",
      identity,
      active,
    });
  } catch (error: any) {
    try {
      await conn.close();
    } catch {}

    return NextResponse.json(
      {
        success: false,
        message: error.message,
      },
      { status: 500 }
    );
  }
}
