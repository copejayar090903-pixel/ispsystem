import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { isAdminRequest } from "@/src/lib/admin-auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  let body: { ids?: string[]; resolved?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Valid JSON is required." }, { status: 400 });
  }
  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    return NextResponse.json({ error: "At least one alert id is required." }, { status: 400 });
  }

  const supabase = createSupabaseServerClient();
  const now = new Date().toISOString();
  const updates = body.resolved
    ? { status: "resolved", resolved_at: now }
    : { status: "acknowledged", acknowledged_at: now };
  const { data, error } = await supabase
    .from("network_alerts")
    .update(updates)
    .in("id", body.ids)
    .select("id");

  if (error?.code === "42P01") {
    return NextResponse.json(
      {
        error: "The network_alerts table is not installed.",
        migrationRequired: "supabase/migrations/003_network_monitoring.sql",
      },
      { status: 503 },
    );
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ updated: data?.length ?? 0 });
}
