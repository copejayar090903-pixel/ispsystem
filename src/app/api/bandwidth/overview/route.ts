import { NextResponse } from "next/server";
import { collectBandwidthOverview } from "@/src/lib/bandwidth-overview";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const period = searchParams.get("period");

  try {
    const overview = await collectBandwidthOverview(period);
    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[Bandwidth Overview Error]:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load bandwidth analytics.",
      },
      { status: 500 },
    );
  }
}
