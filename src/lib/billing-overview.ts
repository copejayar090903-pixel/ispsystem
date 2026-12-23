import { createSupabaseServerClient } from "./supabase";
import type { RevenuePeriod } from "./noc-types";

type Row = Record<string, any>;

export type BillingOverview = {
  capturedAt: string;
  period: RevenuePeriod;
  rangeStart: string;
  rangeEnd: string;
  kpis: {
    totalInvoices: number;
    invoiceCount: number;
    totalRevenue: number;
    collectedPayments: number;
    outstandingBalance: number;
    overdueAccounts: number;
    invoicesChangePct: number | null;
    revenueChangePct: number | null;
    collectedChangePct: number | null;
    outstandingChangePct: number | null;
  };
  trends: {
    invoices: number[];
    revenue: number[];
    collected: number[];
    outstanding: number[];
    overdue: number[];
  };
  revenue: {
    period: RevenuePeriod;
    total: number;
    previousTotal: number;
    changePct: number | null;
    pendingTotal: number;
    series: Array<{ label: string; revenue: number; pending: number }>;
  };
  paymentMethods: Array<{
    key: string;
    label: string;
    amount: number;
    count: number;
    pct: number;
  }>;
  recentPayments: Array<{
    id: string;
    date: string | null;
    customerName: string;
    amount: number;
    method: string;
    status: "paid" | "pending" | "rejected" | "other";
  }>;
  billingStatus: {
    paid: number;
    pending: number;
    overdue: number;
    suspended: number;
    total: number;
  };
  topPlans: Array<{
    planName: string;
    speed: string | null;
    subscribers: number;
    pct: number;
  }>;
  nextBilling: {
    date: string | null;
    daysUntil: number | null;
    accountsDue: number;
  };
};

const PAID_PAYMENT_STATUSES = new Set(["verified", "approved"]);

const METHOD_LABELS: Record<string, string> = {
  gcash: "GCash",
  maya: "Maya",
  bank_transfer: "Bank Transfer",
  instapay: "InstaPay",
  cash: "Cash",
  paymongo: "PayMongo",
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfWeek(date: Date) {
  const copy = startOfDay(date);
  const offset = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - offset);
  return copy;
}

function revenueBucketKey(date: Date, period: RevenuePeriod) {
  if (period === "daily") return dayKey(date);
  if (period === "weekly") return dayKey(startOfWeek(date));
  if (period === "monthly") return monthKey(date);
  return String(date.getFullYear());
}

function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, digits = 2) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function normalizePeriod(value: string | null): RevenuePeriod {
  if (value === "daily" || value === "weekly" || value === "monthly" || value === "yearly") {
    return value;
  }
  return "monthly";
}

function asDate(value: unknown): Date | null {
  if (!value || typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function runQuery(
  promise: PromiseLike<{ data: Row[] | null; error: any }>,
  label: string,
) {
  try {
    const { data, error } = await promise;
    if (error) {
      console.warn(`[Billing Overview] ${label} query failed:`, error.message ?? error);
      return { rows: [] as Row[] };
    }
    return { rows: data ?? [] };
  } catch (error) {
    console.warn(`[Billing Overview] ${label} query threw:`, error);
    return { rows: [] as Row[] };
  }
}

export async function collectBillingOverview(
  rawPeriod?: string | null,
): Promise<BillingOverview> {
  const period = normalizePeriod(rawPeriod ?? null);
  const now = new Date();
  const capturedAt = now.toISOString();
  const todayStart = startOfDay(now);
  const supabase = createSupabaseServerClient();

  const [customersRes, plansRes, billsRes, paymentsRes] = await Promise.all([
    runQuery(
      supabase
        .from("customers")
        .select(
          "id, full_name, account_number, status, due_date, created_at, plan_id, pppoe_username, plans(plan_name, monthly_fee, speed)",
        )
        .limit(5000),
      "customers",
    ),
    runQuery(supabase.from("plans").select("id, plan_name, monthly_fee, speed"), "plans"),
    runQuery(
      supabase
        .from("bills")
        .select(
          "id, customer_id, status, amount_due, due_date, billing_year, billing_month, paid_at, created_at",
        )
        .limit(5000),
      "bills",
    ),
    runQuery(
      supabase
        .from("payments")
        .select(
          "id, customer_id, billing_id, amount_paid, method, reference_number, status, submitted_at, reviewed_at",
        )
        .order("submitted_at", { ascending: false })
        .limit(5000),
      "payments",
    ),
  ]);

  const customers = customersRes.rows.filter((customer) => customer.status !== "deleted");
  const customersById = new Map<string, Row>();
  for (const customer of customers) customersById.set(customer.id, customer);

  const plans = plansRes.rows;
  const payments = paymentsRes.rows;

  // Use the bills table when it has rows. Otherwise build one current invoice
  // per customer, the same way /api/billing does.
  const bills: Row[] =
    billsRes.rows.length > 0
      ? billsRes.rows
      : customers.map((customer) => {
          const due = asDate(customer.due_date) ?? now;
          return {
            id: customer.id,
            customer_id: customer.id,
            status:
              customer.status === "active"
                ? "paid"
                : customer.status === "suspended"
                  ? "suspended"
                  : "unpaid",
            amount_due: Number(customer.plans?.monthly_fee ?? 0),
            due_date: due.toISOString(),
            billing_year: due.getFullYear(),
            billing_month: due.getMonth() + 1,
            paid_at: customer.status === "active" ? due.toISOString() : null,
            created_at: customer.created_at,
          };
        });

  const paidPayments = payments.filter((p) => PAID_PAYMENT_STATUSES.has(String(p.status)));
  const pendingPayments = payments.filter((p) => p.status === "pending");

  const collectedPayments = sum(paidPayments.map((p) => Number(p.amount_paid ?? 0)));
  const outstandingBalance = sum(
    bills
      .filter((bill) => bill.status !== "paid")
      .map((bill) => Number(bill.amount_due ?? 0)),
  );
  const totalRevenue = collectedPayments + outstandingBalance;

  const overdueBills = bills.filter((bill) => {
    if (bill.status === "paid") return false;
    const due = asDate(bill.due_date);
    return due !== null && due.getTime() < todayStart.getTime();
  });

  // ── Revenue series for the selected period tab ───────────────────────────
  const series: Array<{ label: string; revenue: number; pending: number }> = [];
  const seriesByKey = new Map<string, { label: string; revenue: number; pending: number }>();
  let periodStart: Date;
  let previousWindowStart: Date;
  let rangeStart: Date;

  if (period === "daily") {
    periodStart = startOfDay(new Date(now.getTime() - 29 * 86400000));
    for (let i = 0; i < 30; i++) {
      const day = new Date(periodStart.getTime() + i * 86400000);
      const entry = {
        label: day.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(dayKey(day), entry);
    }
    previousWindowStart = new Date(periodStart.getTime() - 30 * 86400000);
    rangeStart = periodStart;
  } else if (period === "weekly") {
    const currentWeekStart = startOfWeek(now);
    periodStart = new Date(currentWeekStart.getTime() - 11 * 7 * 86400000);
    for (let i = 0; i < 12; i++) {
      const week = new Date(periodStart.getTime() + i * 7 * 86400000);
      const entry = {
        label: week.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(dayKey(week), entry);
    }
    previousWindowStart = new Date(periodStart.getTime() - 12 * 7 * 86400000);
    rangeStart = periodStart;
  } else if (period === "monthly") {
    periodStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    for (let i = 0; i < 12; i++) {
      const month = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const entry = {
        label: month.toLocaleDateString("en-PH", { month: "short", year: "2-digit" }),
        revenue: 0,
        pending: 0,
      };
      series.push(entry);
      seriesByKey.set(monthKey(month), entry);
    }
    previousWindowStart = new Date(now.getFullYear(), now.getMonth() - 23, 1);
    rangeStart = periodStart;
  } else {
    const currentYear = now.getFullYear();
    periodStart = new Date(currentYear - 4, 0, 1);
    for (let i = 0; i < 5; i++) {
      const year = currentYear - 4 + i;
      const entry = { label: String(year), revenue: 0, pending: 0 };
      series.push(entry);
      seriesByKey.set(String(year), entry);
    }
    previousWindowStart = new Date(currentYear - 9, 0, 1);
    rangeStart = periodStart;
  }
  const previousWindowEnd = periodStart;

  for (const payment of paidPayments) {
    const date = asDate(payment.submitted_at) ?? asDate(payment.reviewed_at);
    if (!date || date < periodStart) continue;
    const bucket = seriesByKey.get(revenueBucketKey(date, period));
    if (bucket) bucket.revenue += Number(payment.amount_paid ?? 0);
  }
  for (const payment of pendingPayments) {
    const date = asDate(payment.submitted_at);
    if (!date || date < periodStart) continue;
    const bucket = seriesByKey.get(revenueBucketKey(date, period));
    if (bucket) bucket.pending += Number(payment.amount_paid ?? 0);
  }

  const periodTotal = sum(series.map((entry) => entry.revenue));
  const previousTotal = sum(
    paidPayments
      .filter((p) => {
        const date = asDate(p.submitted_at) ?? asDate(p.reviewed_at);
        return date !== null && date >= previousWindowStart && date < previousWindowEnd;
      })
      .map((p) => Number(p.amount_paid ?? 0)),
  );

  // ── Last 8 months of trends for the KPI sparklines ───────────────────────
  const trendMonths: Array<{ key: string; date: Date }> = [];
  for (let i = 7; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    trendMonths.push({ key: monthKey(date), date });
  }
  const trendIndex = new Map(trendMonths.map((month, index) => [month.key, index]));
  const trendInvoices = trendMonths.map(() => 0);
  const trendBilled = trendMonths.map(() => 0);
  const trendCollected = trendMonths.map(() => 0);
  const trendOutstanding = trendMonths.map(() => 0);
  const trendOverdue = trendMonths.map(() => 0);

  for (const bill of bills) {
    const date =
      asDate(bill.due_date) ?? asDate(bill.created_at) ?? asDate(bill.paid_at);
    if (!date) continue;
    const index = trendIndex.get(monthKey(date));
    if (index === undefined) continue;
    trendInvoices[index] += 1;
    trendBilled[index] += Number(bill.amount_due ?? 0);
    if (bill.status !== "paid") {
      trendOutstanding[index] += Number(bill.amount_due ?? 0);
      if (date.getTime() < todayStart.getTime()) trendOverdue[index] += 1;
    }
  }
  for (const payment of paidPayments) {
    const date = asDate(payment.submitted_at) ?? asDate(payment.reviewed_at);
    if (!date) continue;
    const index = trendIndex.get(monthKey(date));
    if (index !== undefined) trendCollected[index] += Number(payment.amount_paid ?? 0);
  }

  // ── Month-over-month changes ─────────────────────────────────────────────
  const thisMonthKey = monthKey(now);
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthKey = monthKey(lastMonthDate);
  const thisMonthIndex = trendIndex.get(thisMonthKey);
  const lastMonthIndex = trendIndex.get(lastMonthKey);
  const monthValue = (values: number[], index: number | undefined) =>
    index === undefined ? 0 : values[index];

  const invoicesThisMonth = trendInvoices[trendMonths.length - 1] ?? 0;
  const invoicesLastMonth = trendInvoices[trendMonths.length - 2] ?? 0;
  const collectedThisMonth = monthValue(trendCollected, thisMonthIndex);
  const collectedLastMonth = monthValue(trendCollected, lastMonthIndex);
  const outstandingThisMonth = monthValue(trendOutstanding, thisMonthIndex);
  const outstandingLastMonth = monthValue(trendOutstanding, lastMonthIndex);
  const billedThisMonth = monthValue(trendBilled, thisMonthIndex);
  const billedLastMonth = monthValue(trendBilled, lastMonthIndex);

  // ── Payment method breakdown (paid payments, by amount) ──────────────────
  const methodMap = new Map<string, { amount: number; count: number }>();
  for (const payment of paidPayments) {
    const raw = String(payment.method ?? "other").toLowerCase();
    const key =
      raw === "gcash" || raw === "maya" || raw === "cash" || raw === "bank_transfer" || raw === "instapay"
        ? raw
        : "others";
    const entry = methodMap.get(key) ?? { amount: 0, count: 0 };
    entry.amount += Number(payment.amount_paid ?? 0);
    entry.count += 1;
    methodMap.set(key, entry);
  }
  const methodTotal = sum(Array.from(methodMap.values(), (entry) => entry.amount));
  const paymentMethods = Array.from(methodMap, ([key, entry]) => ({
    key,
    label: METHOD_LABELS[key] ?? (key === "others" ? "Others" : key),
    amount: round(entry.amount),
    count: entry.count,
    pct: methodTotal > 0 ? round((entry.amount / methodTotal) * 100, 1) : 0,
  })).sort((a, b) => b.amount - a.amount);

  // ── Recent payment transactions ──────────────────────────────────────────
  const recentPayments = payments.slice(0, 8).map((payment) => {
    const customer = customersById.get(payment.customer_id);
    const rawStatus = String(payment.status ?? "").toLowerCase();
    const status: BillingOverview["recentPayments"][number]["status"] =
      PAID_PAYMENT_STATUSES.has(rawStatus)
        ? "paid"
        : rawStatus === "pending"
          ? "pending"
          : rawStatus === "rejected" || rawStatus === "failed"
            ? "rejected"
            : "other";
    const methodKey = String(payment.method ?? "other").toLowerCase();
    return {
      id: String(payment.id),
      date: payment.submitted_at ?? payment.reviewed_at ?? null,
      customerName: customer?.full_name ?? "Unknown customer",
      amount: Number(payment.amount_paid ?? 0),
      method: METHOD_LABELS[methodKey] ?? methodKey,
      status,
    };
  });

  // ── Billing status counts ────────────────────────────────────────────────
  const paidCount = bills.filter((bill) => bill.status === "paid").length;
  const pendingCount = bills.filter((bill) => bill.status !== "paid").length;
  const suspendedCount = customers.filter((c) => c.status === "suspended").length;

  // ── Subscription plan statistics ─────────────────────────────────────────
  const planById = new Map<string, Row>();
  for (const plan of plans) planById.set(String(plan.id), plan);
  const planSubscribers = new Map<string, number>();
  for (const customer of customers) {
    if (!customer.plan_id) continue;
    const key = String(customer.plan_id);
    planSubscribers.set(key, (planSubscribers.get(key) ?? 0) + 1);
  }
  const totalSubscribers = customers.length;
  const topPlans = Array.from(planSubscribers, ([planId, subscribers]) => {
    const plan = planById.get(planId);
    return {
      planName: plan?.plan_name ?? "Unnamed plan",
      speed: plan?.speed ?? null,
      subscribers,
      pct: totalSubscribers > 0 ? round((subscribers / totalSubscribers) * 100, 1) : 0,
    };
  })
    .sort((a, b) => b.subscribers - a.subscribers)
    .slice(0, 5);

  // ── Next billing date ────────────────────────────────────────────────────
  const upcoming = customers
    .map((customer) => ({ customer, due: asDate(customer.due_date) }))
    .filter(
      (entry): entry is { customer: Row; due: Date } =>
        entry.due !== null && entry.due.getTime() >= todayStart.getTime(),
    )
    .sort((a, b) => a.due.getTime() - b.due.getTime());
  const nextDue = upcoming[0]?.due ?? null;
  const nextBilling = {
    date: nextDue ? dayKey(nextDue) : null,
    daysUntil: nextDue
      ? Math.max(0, Math.round((startOfDay(nextDue).getTime() - todayStart.getTime()) / 86400000))
      : null,
    accountsDue: nextDue
      ? upcoming.filter((entry) => dayKey(entry.due) === dayKey(nextDue)).length
      : 0,
  };

  return {
    capturedAt,
    period,
    rangeStart: rangeStart.toISOString(),
    rangeEnd: capturedAt,
    kpis: {
      totalInvoices: bills.length,
      invoiceCount: bills.length,
      totalRevenue: round(totalRevenue),
      collectedPayments: round(collectedPayments),
      outstandingBalance: round(outstandingBalance),
      overdueAccounts: overdueBills.length,
      invoicesChangePct: pctChange(invoicesThisMonth, invoicesLastMonth),
      revenueChangePct: pctChange(
        collectedThisMonth + outstandingThisMonth,
        collectedLastMonth + outstandingLastMonth,
      ),
      collectedChangePct: pctChange(collectedThisMonth, collectedLastMonth),
      outstandingChangePct: pctChange(outstandingThisMonth, outstandingLastMonth),
    },
    trends: {
      invoices: trendInvoices,
      revenue: trendBilled,
      collected: trendCollected,
      outstanding: trendOutstanding,
      overdue: trendOverdue,
    },
    revenue: {
      period,
      total: round(periodTotal),
      previousTotal: round(previousTotal),
      changePct: pctChange(periodTotal, previousTotal),
      pendingTotal: round(sum(series.map((entry) => entry.pending))),
      series: series.map((entry) => ({
        label: entry.label,
        revenue: round(entry.revenue),
        pending: round(entry.pending),
      })),
    },
    paymentMethods,
    recentPayments,
    billingStatus: {
      paid: paidCount,
      pending: pendingCount,
      overdue: overdueBills.length,
      suspended: suspendedCount,
      total: bills.length,
    },
    topPlans,
    nextBilling,
  };
}
