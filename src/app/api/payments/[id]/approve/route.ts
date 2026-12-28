import { NextResponse } from "next/server";
import { requireAdmin } from "@/src/lib/admin-auth";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { sendPaymentConfirmedToCustomer } from "@/src/lib/email";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const paymentId = id || body.paymentId;
    const adminId = body.adminId;

    if (!paymentId) {
      return NextResponse.json({ error: "Payment ID is required." }, { status: 400 });
    }

    const supabase = createSupabaseServerClient();

    // Fetch full payment, customer, and billing info for the receipt
    const { data: payment, error: fetchError } = await supabase
      .from("payments")
      .select(`
        id,
        customer_id,
        billing_id,
        amount_paid,
        method,
        reference_number,
        customers (
          full_name,
          account_number,
          email,
          pppoe_username,
          status,
          due_date,
          plan_id,
          plans (
            id,
            speed,
            monthly_fee
          )
        ),
        bills (
          billing_period_start,
          billing_period_end
        )
      `)
      .eq("id", paymentId)
      .single();

    if (fetchError || !payment) {
      return NextResponse.json({ error: "Payment not found." }, { status: 404 });
    }

    // Update payment record to verified
    const { error: paymentError } = await supabase
      .from("payments")
      .update({
        status: "verified",
        reviewed_by: adminId,
        reviewed_at: new Date().toISOString()
      })
      .eq("id", paymentId);

    if (paymentError) throw paymentError;

    // Update billing record to paid (marks it in reports)
    if (payment.billing_id) {
      const { error: billError } = await supabase
        .from("bills")
        .update({
          status: "paid",
          paid_at: new Date().toISOString()
        })
        .eq("id", payment.billing_id);

      if (billError) throw billError;
    }

    // Cast Supabase nested relations (handles both object and array from Supabase joins)
    const rawCustomer = payment.customers as any;
    const cust = Array.isArray(rawCustomer) ? rawCustomer[0] : rawCustomer;
    const rawBill = payment.bills as any;
    const bill = Array.isArray(rawBill) ? rawBill[0] : rawBill;

    // Check if customer was already renewed on receipt submission (status === 'active')
    // If not active, or if due date is still expired, restore them now as a fallback
    const isOverdue = cust?.due_date && new Date(cust.due_date).getTime() <= Date.now();
    if (cust?.status !== "active" || isOverdue) {
      const { restoreCustomer } = await import("@/src/lib/customer-service");

      let planIdToRestore: string | undefined = cust?.plan_id ?? undefined;
      const rawPlans = cust?.plans;
      const customerPlan = Array.isArray(rawPlans) ? rawPlans[0] : rawPlans;
      if (!customerPlan || customerPlan?.speed === "Expired-Profile") {
        const { data: matchingPlan } = await supabase
          .from("plans")
          .select("id")
          .eq("monthly_fee", payment.amount_paid)
          .neq("speed", "Expired-Profile")
          .limit(1)
          .maybeSingle();

        if (matchingPlan) {
          planIdToRestore = matchingPlan.id;
        }
      }

      await restoreCustomer(payment.customer_id, planIdToRestore);
      console.log(`[Approve Payment] Restored customer ${cust?.full_name} (${payment.customer_id})`);
    } else {
      console.log(`[Approve Payment] Customer ${cust?.full_name} is already active. Skipping duplicate due date extension.`);
    }

    // Send payment confirmation email to the customer (non-blocking)
    if (cust?.email) {
      try {
        await sendPaymentConfirmedToCustomer({
          customerName: cust.full_name,
          customerEmail: cust.email,
          accountNumber: cust.account_number,
          pppoeUsername: cust.pppoe_username,
          amountPaid: Number(payment.amount_paid),
          method: payment.method,
          referenceNumber: payment.reference_number,
          billingPeriod: bill && bill.billing_period_start && bill.billing_period_end
            ? `${bill.billing_period_start} – ${bill.billing_period_end}`
            : null,
          confirmedAt: new Date().toISOString(),
        });
      } catch (emailError) {
        console.error("[Approve Payment] Failed to send payment confirmation email:", emailError);
      }
    }

    return NextResponse.json({
      ok: true,
      message: "Payment approved and confirmed. Customer restored with active connection and renewed due date."
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to approve payment." },
      { status: 500 }
    );
  }
}
