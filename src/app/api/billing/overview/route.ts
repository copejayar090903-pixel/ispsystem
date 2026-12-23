import { NextResponse } from "next/server";
import { collectBillingOverview } from "@/src/lib/billing-overview";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const overview = await collectBillingOverview(searchParams.get("period"));
    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[Billing Overview Error]:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load billing overview.",
      },
      { status: 500 },
    );
  }
}
