import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { getPPPoESecrets, MikrotikError } from "@/src/lib/mikrotik";

export const runtime = "nodejs";

function mikrotikErrorResponse(error: unknown) {
  if (error instanceof MikrotikError) {
    const status = error.code === "LOGIN_FAILED" ? 401 : 503;

    return NextResponse.json({ error: error.message }, { status });
  }

  return NextResponse.json({ error: "Failed to fetch PPPoE accounts." }, { status: 500 });
}

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const accounts = await getPPPoESecrets();

    return NextResponse.json({ accounts });
  } catch (error) {
    return mikrotikErrorResponse(error);
  }
}