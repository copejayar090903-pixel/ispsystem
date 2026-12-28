import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { dbErrorResponse, listAcsDevices } from "@/src/lib/acs-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get("page") ?? "1");
    const pageSize = Number(searchParams.get("pageSize") ?? "25");
    const result = await listAcsDevices({
      search: searchParams.get("search") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      compatibility: searchParams.get("compatibility") ?? undefined,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 25,
    });
    return NextResponse.json(result);
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
