import { NextResponse } from "next/server";
import { collectNocOverview } from "@/src/lib/noc";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const overview = await collectNocOverview(
      searchParams.get("range"),
      searchParams.get("period"),
    );
    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[NOC Overview Error]:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load the NOC dashboard.",
      },
      { status: 500 },
    );
  }
}
