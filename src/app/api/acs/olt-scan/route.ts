import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { OltAcsScanError, scanOltAcsEnrollment } from "@/src/lib/olt-acs-scan";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const result = await scanOltAcsEnrollment();
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof OltAcsScanError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "OLT ACS scan failed." },
      { status: 500 },
    );
  }
}
