import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/src/lib/admin-auth";
import {
  dbErrorResponse,
  executeAcsAction,
  loadDeviceForAction,
} from "@/src/lib/acs-service";

export const runtime = "nodejs";

const wifiSchema = z
  .object({
    confirm: z.literal(true),
    ssid: z.string().trim().min(1).max(32).optional(),
    password: z.string().min(8).max(63).optional(),
    requestedBy: z.string().max(120).optional(),
  })
  .refine((value) => Boolean(value.ssid || value.password), {
    message: "Provide an SSID, a password, or both.",
  });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;

  try {
    const { id } = await params;
    const raw = await request.json().catch(() => ({}));
    if (raw?.confirm !== true) {
      return NextResponse.json(
        { error: "Confirmation is required before changing Wi-Fi settings." },
        { status: 400 },
      );
    }
    const parsed = wifiSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const { ssid, password, requestedBy } = parsed.data;

    const loaded = await loadDeviceForAction(id);
    if (!loaded) {
      return NextResponse.json({ error: "ACS device not found." }, { status: 404 });
    }
    const { supabase, device, discovered, profile } = loaded;

    if (profile && !profile.supports_wifi) {
      return NextResponse.json(
        {
          error: `The vendor profile '${profile.vendor} ${profile.model_pattern}' disables Wi-Fi management.`,
          state: "unsupported",
        },
        { status: 422 },
      );
    }

    const { ssidPath, passwordPath } = discovered.wifiPaths;
    if (ssid && !ssidPath) {
      return NextResponse.json(
        { error: "No Wi-Fi SSID parameter was discovered on this device.", state: "unsupported" },
        { status: 422 },
      );
    }
    if (password && !passwordPath) {
      return NextResponse.json(
        { error: "No Wi-Fi password parameter was discovered on this device.", state: "unsupported" },
        { status: 422 },
      );
    }

    const parameterValues: Array<[string, string, string]> = [];
    const storedParameterValues: Array<[string, string, string]> = [];
    if (ssid && ssidPath) {
      parameterValues.push([ssidPath, ssid, "xsd:string"]);
      storedParameterValues.push([ssidPath, ssid, "xsd:string"]);
    }
    if (password && passwordPath) {
      parameterValues.push([passwordPath, password, "xsd:string"]);
      storedParameterValues.push([passwordPath, "***", "xsd:string"]);
    }

    const result = await executeAcsAction({
      supabase,
      device,
      actionType: "wifi_update",
      task: { name: "setParameterValues", parameterValues },
      storedPayload: {
        parameterValues: storedParameterValues,
        ssid: ssid ?? null,
        passwordChanged: Boolean(password),
      },
      description: `Wi-Fi settings changed: SSID ${ssid ? `set to "${ssid}"` : "unchanged"}, password ${
        password ? "changed (value not logged)" : "unchanged"
      }.`,
      requestedBy: requestedBy ?? "admin",
    });

    if (result.status === 200 && ssid && ssidPath) {
      const nextParameters = { ...device.parameters, [ssidPath]: ssid };
      if (passwordPath && nextParameters[passwordPath] !== undefined) {
        nextParameters[passwordPath] = "***";
      }
      const { error: syncError } = await supabase
        .from("acs_devices")
        .update({
          wifi_ssid: ssid,
          parameters: nextParameters,
          updated_at: new Date().toISOString(),
        })
        .eq("id", device.id);
      if (syncError && !isMissingSyncError(syncError)) {
        console.warn("[ACS wifi] Could not update cached Wi-Fi parameter:", syncError.message);
      }
    }

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    const failure = dbErrorResponse(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

function isMissingSyncError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: string }).code;
  return code === "42P01" || code === "PGRST205" || code === "42703";
}
