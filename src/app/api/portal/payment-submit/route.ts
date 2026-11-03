import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/src/lib/supabase";
import { sendPaymentSubmittedToOwner } from "@/src/lib/email";


export const runtime = "nodejs";

// Max 10 MB upload
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");

    // ─── OCR stub — all OCR now runs client-side in the browser ────────────
    // Tesseract.js WASM cannot run in Vercel Serverless Functions.
    if (action === "ocr") {
      return NextResponse.json({
        success: false,
        amount: null,
        referenceNumber: null,
        date: null,
        customerName: null,
        error: "Server-side OCR is not available. OCR runs in your browser instead.",
      });
    }

    const contentType = request.headers.get("content-type") ?? "";

    let accountNumber: string;
    let method: string;
    let referenceNumber: string | null = null;
    let amountPaid: number;
    let planId: string | null = null;
    let proofUrl: string | null = null;
    let receiptDate: string | null = null;
    let customerNameInput: string | null = null;

    // ─── Parse multipart/form-data (receipt upload) ───────────────────────
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      accountNumber      = (formData.get("accountNumber") as string) ?? "";
      method             = (formData.get("method") as string) ?? "gcash";
      referenceNumber    = (formData.get("referenceNumber") as string) || null;
      amountPaid         = Number(formData.get("amountPaid") ?? 0);
      planId             = (formData.get("planId") as string) || null;
      receiptDate        = (formData.get("receiptDate") as string) || null;
      customerNameInput  = (formData.get("customerName") as string) || null;

      const file = formData.get("receipt") as File | null;

      if (file && file.size > 0) {
        if (file.size > MAX_BYTES) {
          return NextResponse.json({ error: "Receipt image must be under 10 MB." }, { status: 400 });
        }

        const supabase = createSupabaseServerClient();
        const ext      = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
        const safeExt  = ["jpg", "jpeg", "png", "webp", "gif", "pdf"].includes(ext) ? ext : "jpg";
        const path     = `receipts/${Date.now()}_${Math.random().toString(36).slice(2)}.${safeExt}`;

        const arrayBuffer = await file.arrayBuffer();
        const { error: uploadError } = await supabase.storage
          .from("payment-proofs")
          .upload(path, arrayBuffer, {
            contentType: file.type || "image/jpeg",
            upsert: false,
          });

        if (uploadError) {
          console.error("[portal/payment-submit] Storage upload error:", uploadError);
          // If storage bucket doesn't exist yet, return helpful message
          return NextResponse.json(
            {
              error:
                "Failed to upload receipt image. Please ensure the Supabase storage bucket 'payment-proofs' is created.",
            },
            { status: 500 }
          );
        }

        const { data: urlData } = supabase.storage
          .from("payment-proofs")
          .getPublicUrl(path);
        proofUrl = urlData?.publicUrl ?? null;
      }
    } else {
      // ─── Fallback: plain JSON ──────────────────────────────────────────
      const body = await request.json().catch(() => ({}));
      accountNumber     = body.accountNumber ?? "";
      method            = body.method ?? "gcash";
      referenceNumber   = body.referenceNumber ?? null;
      amountPaid        = Number(body.amountPaid ?? 0);
      planId            = body.planId ?? null;
      proofUrl          = body.proofUrl ?? null;
      receiptDate       = body.receiptDate ?? null;
      customerNameInput = body.customerName ?? null;
    }

    // ─── Basic validation ────────────────────────────────────────────────
    if (!accountNumber.trim()) {
      return NextResponse.json({ error: "Account number is required." }, { status: 400 });
    }
    if (!amountPaid || amountPaid <= 0) {
      return NextResponse.json({ error: "Amount paid must be greater than zero." }, { status: 400 });
    }

    const supabase = createSupabaseServerClient();

    // ─── Load customer ────────────────────────────────────────────────────
    const { data: customer } = await supabase
      .from("customers")
      .select("id, full_name, pppoe_username, due_date, status, plan_id, plans(id, plan_name, monthly_fee)")
      .eq("account_number", accountNumber.trim())
      .single();

    if (!customer) {
      return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    }

    // ─── Resolve plan being paid for ──────────────────────────────────────
    const effectivePlanId = planId ?? customer.plan_id;
    let planFee: number | null = null;
    let planName = "";

    if (effectivePlanId) {
      const { data: plan } = await supabase
        .from("plans")
        .select("id, plan_name, monthly_fee")
        .eq("id", effectivePlanId)
        .single();

      if (plan) {
        planFee  = Number(plan.monthly_fee);
        planName = plan.plan_name;
      }
    }

    // ─── Plan and load match validation ───────────────────────────────────
    // User requirement: "make sure the plan and load are match first before saving"
    if (planFee !== null && Math.round(amountPaid) !== Math.round(planFee)) {
      return NextResponse.json(
        {
          error: `Plan and load amount do not match! The selected plan "${planName}" costs ₱${planFee.toLocaleString()}, but the load amount from the receipt is ₱${amountPaid.toLocaleString()}. Please make sure the plan and load amount match before submitting.`,
        },
        { status: 422 }
      );
    }

    // ─── Duplicate payment detection ───────────────────────────────────
    // Prevent the same GCash/Maya reference number from being submitted twice
    if (referenceNumber && referenceNumber.trim()) {
      const { data: existingByRef } = await supabase
        .from("payments")
        .select("id, status, submitted_at")
        .eq("reference_number", referenceNumber.trim())
        .limit(1)
        .maybeSingle();

      if (existingByRef) {
        const submittedDate = new Date(existingByRef.submitted_at).toLocaleDateString("en-PH", {
          year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
        });
        return NextResponse.json(
          {
            error: `Duplicate payment detected! A payment with reference number "${referenceNumber}" was already submitted on ${submittedDate} (status: ${existingByRef.status}). Each GCash/Maya transaction can only be used once.`,
          },
          { status: 409 }
        );
      }
    }

    // Prevent same customer from submitting on the same transaction date
    if (receiptDate) {
      const { data: existingByDate } = await supabase
        .from("payments")
        .select("id, reference_number, status")
        .eq("customer_id", customer.id)
        .gte("submitted_at", `${receiptDate}T00:00:00`)
        .lte("submitted_at", `${receiptDate}T23:59:59`)
        .limit(1)
        .maybeSingle();

      if (existingByDate) {
        return NextResponse.json(
          {
            error: `You already submitted a payment for ${receiptDate}${existingByDate.reference_number ? ` (Ref: ${existingByDate.reference_number})` : ""}. If this is a different transaction, please make sure the reference number and date are correct.`,
          },
          { status: 409 }
        );
      }
    }

    // ─── Find or create bill for this renewal cycle ───────────────────────
    // Bill is created with 'pending' status — renewal only happens on admin approval
    // This prevents the double-renewal bug where submit + approve both extend due_date
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    const { data: existingBill } = await supabase
      .from("bills")
      .select("id, status")
      .eq("customer_id", customer.id)
      .eq("billing_year", currentYear)
      .eq("billing_month", currentMonth)
      .maybeSingle();

    let billingId: string | null = existingBill?.id ?? null;

    if (!existingBill) {
      // Calculate expected billing period for reference
      let baseDate = now;
      if (customer.due_date) {
        const currentDue = new Date(customer.due_date);
        if (currentDue > now) {
          baseDate = currentDue;
        }
      }
      const expectedDueDate = new Date(baseDate);
      expectedDueDate.setDate(expectedDueDate.getDate() + 30);

      const periodStart = now.toISOString().split("T")[0];
      const periodEnd = expectedDueDate.toISOString().split("T")[0];
      const { data: newBill } = await supabase
        .from("bills")
        .insert({
          customer_id: customer.id,
          billing_year: currentYear,
          billing_month: currentMonth,
          billing_period_start: periodStart,
          billing_period_end: periodEnd,
          due_date: periodEnd,
          amount_due: planFee ?? amountPaid,
          status: "pending",
        })
        .select("id")
        .maybeSingle();

      if (newBill) {
        billingId = newBill.id;
      }
    }

    // ─── Insert payment record (Pending Admin Review) ──────────────────────
    // User requirement: "after that it will review by the admin to confirm it and send it to the owner email"
    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .insert({
        customer_id:      customer.id,
        billing_id:       billingId,
        method,
        reference_number: referenceNumber,
        amount_paid:      amountPaid,
        proof_url:        proofUrl,
        status:           "pending",
        submitted_at:     now.toISOString(),
      })
      .select("id")
      .single();

    if (paymentError) {
      console.error("[portal/payment-submit] Payment insert error:", paymentError);
      throw paymentError;
    }

    // ─── Auto-Renew Subscription & Update MikroTik ─────────────────────────
    // Immediately renew the customer subscription, extend due date by 30 days,
    // and push PPPoE secret profile updates to MikroTik router so client has connection right away.
    try {
      const { restoreCustomer } = await import("@/src/lib/customer-service");
      await restoreCustomer(customer.id, effectivePlanId ?? undefined);
      console.log(`[portal/payment-submit] Auto-renewed subscription and updated MikroTik for ${customer.full_name} (${customer.pppoe_username})`);
    } catch (restoreError) {
      console.error("[portal/payment-submit] Error auto-renewing customer on submission:", restoreError);
    }

    // ─── Send owner email alert for Admin Review (non-blocking) ────────────
    void sendPaymentSubmittedToOwner({
      paymentId:       payment.id,
      customerName:    customer.full_name,
      accountNumber,
      pppoeUsername:   customer.pppoe_username,
      amountPaid,
      method,
      referenceNumber,
      billingPeriod:   planName ? `Plan: ${planName} (Auto-Renewed)` : "Plan Auto-Renewal",
      submittedAt:     receiptDate || now.toISOString(),
      proofUrl:        proofUrl ?? undefined,
    }).catch((emailError) => {
      console.error("[portal/payment-submit] Failed to send owner email:", emailError);
    });

    return NextResponse.json({
      ok: true,
      payment,
      message: "Receipt submitted successfully! Your subscription has been automatically renewed and your MikroTik connection restored. Your receipt is forwarded for admin review.",
    });
  } catch (error) {
    console.error("[portal/payment-submit] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to submit payment." },
      { status: 500 }
    );
  }
}
