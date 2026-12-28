import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { cache } from "@/src/lib/redis";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import {
  getVsolOltBridgeConfig,
  getVsolOltConfig,
  normalizeSerial,
  parseVsolOltSnapshot,
  readVsolOltBridgeSnapshot,
  readVsolOnus,
} from "@/src/lib/vsol-olt";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as {
      customerId?: unknown;
      onuIndex?: unknown;
      snapshot?: unknown;
    };
    if (typeof body.customerId !== "string" || typeof body.onuIndex !== "string") {
      return NextResponse.json(
        { error: "Customer and ONU serial selection are required." },
        { status: 400 },
      );
    }

    let onus;
    if (body.snapshot === undefined) {
      onus = getVsolOltBridgeConfig()
        ? (await readVsolOltBridgeSnapshot()).onus
        : await readVsolOnus(getVsolOltConfig());
    } else {
      try {
        onus = parseVsolOltSnapshot(body.snapshot).onus;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid OLT snapshot.";
        return NextResponse.json({ error: message }, { status: 400 });
      }
    }
    const selectedOnu = onus.find((onu) => onu.index === body.onuIndex);
    if (!selectedOnu?.serial || !selectedOnu.pon || !selectedOnu.onuId) {
      return NextResponse.json(
        { error: "The selected ONU serial or PON location is not available from the OLT." },
        { status: 404 },
      );
    }

    const supabase = createSupabaseServerClient();
    const { data: customers, error: customersError } = await supabase
      .from("customers")
      .select("id, olt_pon, olt_onu_id, olt_onu_serial")
      .neq("status", "deleted");

    if (customersError) {
      throw new Error(`Failed to check existing ONU assignments: ${customersError.message}`);
    }

    const serial = normalizeSerial(selectedOnu.serial);
    const duplicate = (customers ?? []).find(
      (customer) =>
        customer.id !== body.customerId &&
        (normalizeSerial(customer.olt_onu_serial) === serial ||
          (customer.olt_pon === selectedOnu.pon &&
            customer.olt_onu_id === selectedOnu.onuId)),
    );
    if (duplicate) {
      return NextResponse.json(
        { error: "This ONU is already assigned to another customer." },
        { status: 409 },
      );
    }

    const { data: updatedCustomer, error: updateError } = await supabase
      .from("customers")
      .update({
        olt_pon: selectedOnu.pon,
        olt_onu_id: selectedOnu.onuId,
        olt_onu_serial: selectedOnu.serial,
      })
      .eq("id", body.customerId)
      .neq("status", "deleted")
      .select("id")
      .maybeSingle();

    if (updateError) {
      throw new Error(`Failed to assign the ONU serial: ${updateError.message}`);
    }
    if (!updatedCustomer) {
      return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    }

    await cache.del("dashboard:stats");
    await cache.invalidatePattern("customers:*");

    return NextResponse.json({
      customerId: updatedCustomer.id,
      serial: selectedOnu.serial,
      pon: selectedOnu.pon,
      onuId: selectedOnu.onuId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to assign ONU serial.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
