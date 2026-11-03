import { createSupabaseServerClient } from "@/src/lib/supabase";
import {
  changePPPoEProfile,
  enablePPPoE,
  disconnectPPPoE,
  MikrotikError,
  syncPPPoECustomer,
} from "@/src/lib/mikrotik";
import { writeLog } from "@/src/lib/activity-log";
import { cache } from "@/src/lib/redis";

/**
 * Unified service function to restore a customer connection and extend their due date.
 * Typically triggered immediately when payment is verified (manual approval or PayMongo).
 *
 * @param customerId The UUID of the customer to restore.
 * @param newPlanId  Optional. If the customer paid for a different plan, pass its UUID here
 *                   to update their subscription and apply the new PPPoE speed profile.
 */
export async function restoreCustomer(customerId: string, newPlanId?: string): Promise<void> {
  const supabase = createSupabaseServerClient();
  const now = new Date();

  // 1. Fetch customer details with plan parameters
  const { data: customer, error: fetchError } = await supabase
    .from("customers")
    .select(`
      id,
      full_name,
      pppoe_username,
      status,
      due_date,
      plan_id,
      plans (
        id,
        speed
      )
    `)
    .eq("id", customerId)
    .single();

  if (fetchError || !customer) {
    throw new Error(`Customer lookup failed during restoration: ${fetchError?.message ?? "Customer not found."}`);
  }

  // Safely extract plan (handles both object and array from Supabase joins)
  let rawPlan = customer.plans as any;
  let plan = Array.isArray(rawPlan) ? rawPlan[0] : rawPlan;

  // If a new plan is being applied, update plan_id first and fetch the new plan's details
  if (newPlanId && newPlanId !== customer.plan_id) {
    const { error: planUpdateError } = await supabase
      .from("customers")
      .update({ plan_id: newPlanId })
      .eq("id", customerId);

    if (planUpdateError) {
      console.error(`[CustomerService] Failed to update customer plan: ${planUpdateError.message}`);
    }

    // Fetch the new plan's speed
    const { data: newPlan } = await supabase
      .from("plans")
      .select("id, speed")
      .eq("id", newPlanId)
      .maybeSingle();

    if (newPlan) {
      plan = newPlan;
      console.log(`[CustomerService] Plan updated to ${newPlanId} (speed: ${newPlan.speed}) for ${customer.full_name}`);
    }
  }

  // If plan is missing or still set to Expired-Profile, find the real subscribed plan
  if (!plan?.speed || plan.speed === "Expired-Profile") {
    if (customer.plan_id) {
      const { data: directPlan } = await supabase
        .from("plans")
        .select("id, speed")
        .eq("id", customer.plan_id)
        .neq("speed", "Expired-Profile")
        .maybeSingle();

      if (directPlan?.speed) {
        plan = directPlan;
      }
    }

    // Fallback: look up first non-expired plan from plans table
    if (!plan?.speed || plan.speed === "Expired-Profile") {
      const { data: fallbackPlan } = await supabase
        .from("plans")
        .select("id, speed")
        .neq("speed", "Expired-Profile")
        .limit(1)
        .maybeSingle();

      if (fallbackPlan?.speed) {
        plan = fallbackPlan;
      }
    }
  }

  const targetProfile = plan?.speed && plan.speed !== "Expired-Profile" ? plan.speed : "default";
  const pppoeUsername = customer.pppoe_username;
  const previousStatus = customer.status;

  console.log(`[CustomerService] Starting restoration for ${customer.full_name} (${pppoeUsername}). targetProfile: ${targetProfile}`);

  // 2. Calculate new due date (extend by 30 days from previous due date if in future, else 30 days from now)
  let newDueDate: Date;
  const currentDueDate = customer.due_date ? new Date(customer.due_date) : null;
  if (currentDueDate && currentDueDate.getTime() > now.getTime()) {
    newDueDate = new Date(currentDueDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  } else {
    newDueDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  }
  const newDueDateStr = newDueDate.toISOString();

  // 3. Update database record: status -> 'active', due_date -> newDueDate
  const updatePayload: Record<string, any> = {
    status: "active",
    due_date: newDueDateStr,
  };
  if (plan?.id && plan.id !== customer.plan_id && plan.speed !== "Expired-Profile") {
    updatePayload.plan_id = plan.id;
  }

  const { error: updateError } = await supabase
    .from("customers")
    .update(updatePayload)
    .eq("id", customer.id);

  if (updateError) {
    throw new Error(`Failed to update customer database record: ${updateError.message}`);
  }
  console.log(`[CustomerService] Customer ${customer.full_name} marked active in DB. Due date: ${newDueDateStr.split("T")[0]}`);

  // 4. MikroTik synchronization in a single fast connection: Re-enable secret + Change speed profile + Disconnect session
  let mikrotikNotes = "";
  try {
    const shouldEnable = previousStatus !== "active";
    await syncPPPoECustomer(pppoeUsername, targetProfile, shouldEnable);
    console.log(`[CustomerService] MikroTik restored in 1 session for ${pppoeUsername}: enabled=${shouldEnable}, profile=${targetProfile}`);
  } catch (mikrotikErr) {
    if (mikrotikErr instanceof MikrotikError && mikrotikErr.code === "NOT_FOUND") {
      console.warn(`[CustomerService] MikroTik secret not found for ${pppoeUsername} during restore.`);
    } else {
      console.error(`[CustomerService] Error syncing MikroTik for ${pppoeUsername}:`, mikrotikErr);
      mikrotikNotes += ` Router warning: ${mikrotikErr instanceof Error ? mikrotikErr.message : String(mikrotikErr)}.`;
    }
  }

  // 5. Write to activity log
  await writeLog({
    event_type: "status_change",
    description: `Restored ${customer.full_name} (${pppoeUsername}) to active. Speed profile set to ${targetProfile}. Next due date: ${newDueDateStr.split("T")[0]}.${mikrotikNotes ? ` [MikroTik Note:${mikrotikNotes}]` : ""}`,
    pppoe_username: pppoeUsername,
    customer_name: customer.full_name,
    metadata: {
      previousStatus,
      newStatus: "active",
      profile: targetProfile,
      newDueDate: newDueDateStr,
      mikrotikNotes: mikrotikNotes || "OK",
    },
  });

  // 6. Invalidate Redis cache
  await cache.del("dashboard:stats");
  await cache.invalidatePattern("customers:*");
  console.log(`[CustomerService] Successfully activated & restored customer ${customer.full_name}. Caches invalidated.`);
}
