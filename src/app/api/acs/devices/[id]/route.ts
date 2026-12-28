import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { dbErrorResponse, getAcsDeviceDetail } from "@/src/lib/acs-service";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { id } = await params;
    const detail = await getAcsDeviceDetail(id);
    if (!detail) {
      return NextResponse.json({ error: "ACS device not found." }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
