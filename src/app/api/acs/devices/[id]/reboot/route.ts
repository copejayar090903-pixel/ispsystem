import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import {
  dbErrorResponse,
  executeAcsAction,
  loadDeviceForAction,
} from "@/src/lib/acs-service";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    if (body?.confirm !== true) {
      return NextResponse.json(
        { error: "Confirmation is required before rebooting a device." },
        { status: 400 },
      );
    }

    const loaded = await loadDeviceForAction(id);
    if (!loaded) {
      return NextResponse.json({ error: "ACS device not found." }, { status: 404 });
    }
    const { supabase, device, profile } = loaded;
    if (profile && !profile.supports_reboot) {
      return NextResponse.json(
        {
          error: `The vendor profile '${profile.vendor} ${profile.model_pattern}' disables remote reboot.`,
          state: "unsupported",
        },
        { status: 422 },
      );
    }

    const result = await executeAcsAction({
      supabase,
      device,
      actionType: "reboot",
      task: { name: "reboot" },
      storedPayload: {},
      description: "Remote reboot requested by an administrator.",
      requestedBy: (typeof body?.requestedBy === "string" ? body.requestedBy : "admin").slice(0, 120),
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
