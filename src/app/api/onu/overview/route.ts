import { NextResponse } from "next/server";
import { collectOnuOverview } from "@/src/lib/onu-overview";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const overview = await collectOnuOverview();
    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[ONU Overview Error]:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to load ONU overview.",
      },
      { status: 500 },
    );
  }
}
