import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { GenieacsError, getAcsAdapterInfo, getGenieacsConfig } from "@/src/lib/genieacs";
import { AcsMigrationError, dbErrorResponse, syncAcsDevices } from "@/src/lib/acs-service";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const result = await syncAcsDevices();
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AcsMigrationError) {
      return NextResponse.json(
        { error: error.message, migrationRequired: error.migrationRequired },
        { status: 503 },
      );
    }
    if (error instanceof GenieacsError) {
      return NextResponse.json(
        {
          error: error.message,
          state: error.state,
          adapter: getAcsAdapterInfo(getGenieacsConfig()),
        },
        { status: error.state === "not_configured" ? 503 : 502 },
      );
    }
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
