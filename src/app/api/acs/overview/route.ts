import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { checkAcsConnection } from "@/src/lib/genieacs";
import { dbErrorResponse, getAcsOverview } from "@/src/lib/acs-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const shouldCheck = url.searchParams.get("check") === "1";
    const overview = await getAcsOverview();
    if (shouldCheck) {
      overview.connectionCheck = await checkAcsConnection();
    }
    return NextResponse.json(overview);
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
