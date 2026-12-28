import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import {
  dbErrorResponse,
  executeAcsAction,
  loadDeviceForAction,
} from "@/src/lib/acs-service";

export const runtime = "nodejs";

const diagnosticsSchema = z.object({
  confirm: z.boolean().optional(),
  scope: z.enum(["full", "wan", "wifi"]).default("full"),
  requestedBy: z.string().max(120).optional(),
});

const WAN_PATTERN = /(WAN|PPP|IP\.Interface|ExternalIPAddress|ConnectionStatus|IPAddress)/;
const WIFI_PATTERN = /(WLAN|WiFi|WLan)/;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { id } = await params;
    const raw = await request.json().catch(() => ({}));
    const parsed = diagnosticsSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const { scope, requestedBy } = parsed.data;

    const loaded = await loadDeviceForAction(id);
    if (!loaded) {
      return NextResponse.json({ error: "ACS device not found." }, { status: 404 });
    }
    const { supabase, device, discovered, profile } = loaded;

    if (profile && !profile.supports_diagnostics) {
      return NextResponse.json(
        {
          error: `The vendor profile '${profile.vendor} ${profile.model_pattern}' disables diagnostics.`,
          state: "unsupported",
        },
        { status: 422 },
      );
    }

    const allPaths = discovered.diagnosticPaths;
    const parameterNames =
      scope === "wan"
        ? allPaths.filter((path) => WAN_PATTERN.test(path))
        : scope === "wifi"
          ? allPaths.filter((path) => WIFI_PATTERN.test(path))
          : allPaths;

    if (parameterNames.length === 0) {
      return NextResponse.json(
        {
          error: "No readable diagnostic parameters were discovered for this device.",
          state: "unsupported",
        },
        { status: 422 },
      );
    }

    const result = await executeAcsAction({
      supabase,
      device,
      actionType: "diagnostics",
      task: { name: "getParameterValues", parameterNames },
      storedPayload: { scope, parameterNames },
      description: `Diagnostics requested (${scope}, ${parameterNames.length} readable parameter${
        parameterNames.length === 1 ? "" : "s"
      }).`,
      requestedBy: requestedBy ?? "admin",
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
