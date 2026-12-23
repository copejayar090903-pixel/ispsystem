"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  CalendarClock,
  CalendarDays,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Download,
  Info,
  Mail,
  MailCheck,
  MailX,
  MessageSquare,
  Printer,
  Receipt,
  RefreshCw,
  Send,
  Settings2,
  TrendingUp,
  User,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { DataTable } from "@/src/components/admin/data-table";
import { KpiCard } from "@/src/components/admin/kpi-card";
import { StatusBadge } from "@/src/components/admin/status-badge";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Skeleton } from "@/src/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/src/components/ui/table";
import { cn, formatCurrency } from "@/src/lib/utils";
import type { BillingOverview } from "@/src/lib/billing-overview";
import type { RevenuePeriod } from "@/src/lib/noc-types";

type Bill = {
  id: string;
  customer_id: string;
  billing_year: number;
  billing_month: number;
  billing_period_start: string;
  billing_period_end: string;
  due_date: string;
  amount_due: number;
  status: "paid" | "unpaid" | "overdue" | "suspended";
  paid_at: string | null;
  suspended_at: string | null;
  created_at: string;
  reminder_sent_at: string | null;
  sms_reminder_sent_at?: string | null;
  customers?: {
    full_name: string;
    account_number: string;
    email?: string | null;
    contact_number?: string | null;
    pppoe_username: string;
    status: string;
    plans?: {
      plan_name: string;
      speed: string;
      monthly_fee: number;
    };
  };
  payments?: Array<{
    id: string;
    method: string;
    reference_number: string | null;
    amount_paid: number;
    status: string;
    submitted_at: string;
    reviewed_at: string;
  }>;
};

type ReminderScheduleConfig = {
  enabled: boolean;
  hour: number;
  minute: number;
  daysBeforeDue: number;
  channels: string[];
  lastRunAt: string | null;
  nextRunAt: string | null;
};

const DEFAULT_SCHEDULE: ReminderScheduleConfig = {
  enabled: false,
  hour: 8,
  minute: 0,
  daysBeforeDue: 3,
  channels: ["email", "sms"],
  lastRunAt: null,
  nextRunAt: null,
};

const PERIOD_TABS: Array<{ value: RevenuePeriod; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const METHOD_COLORS = ["#2563eb", "#10b981", "#f59e0b", "#8b5cf6", "#64748b"];
const METHOD_DOT_COLORS: Record<string, string> = {
  gcash: "#2563eb",
  maya: "#10b981",
  bank_transfer: "#8b5cf6",
  instapay: "#8b5cf6",
  cash: "#f59e0b",
  others: "#64748b",
};

function peso(value: number) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

function compactPeso(value: number) {
  if (value >= 1000) return `₱${(value / 1000).toFixed(0)}k`;
  return `₱${value}`;
}

function formatDateRange(start: string, end: string) {
  const fmt = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

function formatShortDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const paymentStatusStyles: Record<
  BillingOverview["recentPayments"][number]["status"],
  string
> = {
  paid: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
  pending: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  rejected: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  other: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
};

const paymentStatusLabels: Record<
  BillingOverview["recentPayments"][number]["status"],
  string
> = {
  paid: "Paid",
  pending: "Pending",
  rejected: "Rejected",
  other: "Other",
};

const tooltipStyle = {
  backgroundColor: "#0f172a",
  border: "1px solid #1e293b",
  borderRadius: 12,
  color: "#e2e8f0",
  fontSize: 12,
};

function PanelHeader({
  icon: Icon,
  title,
  action,
}: {
  icon?: typeof Receipt;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
        {Icon ? <Icon className="h-4 w-4 text-blue-600" /> : null}
        {title}
      </h2>
      {action}
    </div>
  );
}

export default function BillingPage() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [billsLoading, setBillsLoading] = useState(true);
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [overviewPeriod, setOverviewPeriod] = useState<RevenuePeriod>("daily");
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [generating, setGenerating] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [sendingReminderFor, setSendingReminderFor] = useState<string | null>(null);
  const [confirmBill, setConfirmBill] = useState<Bill | null>(null);
  const [sendEmailChannel, setSendEmailChannel] = useState(true);
  const [sendSmsChannel, setSendSmsChannel] = useState(true);

  // ── Auto-Reminder Schedule State ──────────────────────────────────────────
  const [scheduleConfig, setScheduleConfig] = useState<ReminderScheduleConfig>(DEFAULT_SCHEDULE);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleExpanded, setScheduleExpanded] = useState(false);
  const [editSchedule, setEditSchedule] = useState<ReminderScheduleConfig>(DEFAULT_SCHEDULE);

  const overviewInFlight = useRef(false);

  const loadOverview = useCallback(async (period: RevenuePeriod, silent = false) => {
    if (silent && overviewInFlight.current) return;
    overviewInFlight.current = true;
    if (silent) setRefreshing(true);
    else setOverviewLoading(true);
    try {
      const res = await fetch(`/api/billing/overview?period=${period}`, { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load billing overview.");
      setOverview(payload as BillingOverview);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load billing overview.");
    } finally {
      overviewInFlight.current = false;
      setOverviewLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadBillingData = useCallback(async (silent = false) => {
    if (!silent) setBillsLoading(true);
    try {
      const response = await fetch("/api/billing", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Failed to fetch billings.");
      setBills(payload.bills ?? []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load billing history.");
    } finally {
      setBillsLoading(false);
    }
  }, []);

  const loadScheduleConfig = useCallback(async () => {
    setScheduleLoading(true);
    try {
      const res = await fetch("/api/billing/reminders/settings", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load schedule.");
      setScheduleConfig(data.config);
      setEditSchedule(data.config);
    } catch {
      // Non-fatal — use defaults silently
    } finally {
      setScheduleLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(overviewPeriod);
  }, [loadOverview, overviewPeriod]);

  useEffect(() => {
    void loadBillingData();
    void loadScheduleConfig();
  }, [loadBillingData, loadScheduleConfig]);

  useEffect(() => {
    if (confirmBill) {
      setSendEmailChannel(!!confirmBill.customers?.email);
      setSendSmsChannel(
        !!confirmBill.customers?.contact_number && confirmBill.customers?.contact_number !== "-",
      );
    }
  }, [confirmBill]);

  async function saveSchedule() {
    setScheduleSaving(true);
    try {
      const res = await fetch("/api/billing/reminders/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editSchedule),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed.");
      setScheduleConfig(data.config);
      setEditSchedule(data.config);
      toast.success(
        data.config.enabled
          ? `✅ Auto-reminders enabled — daily at ${String(data.config.hour).padStart(2, "0")}:${String(data.config.minute).padStart(2, "0")} PHT, ${data.config.daysBeforeDue} day(s) before due.`
          : "Auto-reminders disabled.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save schedule.");
    } finally {
      setScheduleSaving(false);
    }
  }

  function handleSendReminderForBill(bill: Bill) {
    const hasEmail = !!bill.customers?.email;
    const hasPhone = !!bill.customers?.contact_number && bill.customers?.contact_number !== "-";
    if (!hasEmail && !hasPhone) {
      toast.error(
        `Neither email nor phone number is on file for ${bill.customers?.full_name ?? "this customer"}. Please update their profile first.`,
      );
      return;
    }
    setConfirmBill(bill);
  }

  async function confirmAndSend() {
    if (!confirmBill) return;
    const bill = confirmBill;

    const selectedChannels: string[] = [];
    if (sendEmailChannel) selectedChannels.push("email");
    if (sendSmsChannel) selectedChannels.push("sms");

    if (selectedChannels.length === 0) {
      toast.error("Please select at least one notification channel.");
      return;
    }

    setConfirmBill(null);
    setSendingReminderFor(bill.id);
    try {
      const response = await fetch(`/api/billing/reminders/${bill.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: selectedChannels }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Failed to send reminder.");

      let msg = "✅ Reminders sent:";
      if (payload.emailSent) msg += " Email";
      if (payload.smsSent) msg += (payload.emailSent ? " &" : "") + " SMS";
      toast.success(msg);

      setBills((prev) =>
        prev.map((b) =>
          b.id === bill.id
            ? {
                ...b,
                reminder_sent_at: payload.emailSent ? payload.sentAt : b.reminder_sent_at,
                sms_reminder_sent_at: payload.smsSent ? payload.sentAt : b.sms_reminder_sent_at,
              }
            : b,
        ),
      );
      if (selectedBill?.id === bill.id) {
        setSelectedBill((prev) =>
          prev
            ? {
                ...prev,
                reminder_sent_at: payload.emailSent ? payload.sentAt : prev.reminder_sent_at,
                sms_reminder_sent_at: payload.smsSent ? payload.sentAt : prev.sms_reminder_sent_at,
              }
            : prev,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send reminders.");
    } finally {
      setSendingReminderFor(null);
    }
  }

  async function handleSendReminders() {
    setSendingReminders(true);
    try {
      const response = await fetch("/api/billing/reminders", { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Failed to send reminders.");

      const emailSent = payload.email?.sent ?? 0;
      const smsSent = payload.sms?.sent ?? 0;
      const emailErrors = payload.email?.errorCount ?? 0;
      const smsErrors = payload.sms?.errorCount ?? 0;

      if (emailSent === 0 && smsSent === 0) {
        toast.info("No unpaid bills due in 3 days — no reminders sent.");
      } else {
        toast.success(
          `✅ Reminders sent: ${emailSent} via Email, ${smsSent} via SMS.` +
            (emailErrors > 0 || smsErrors > 0 ? ` Errors: ${emailErrors + smsErrors}.` : ""),
        );
        void loadBillingData(true);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send billing reminders.");
    } finally {
      setSendingReminders(false);
    }
  }

  async function handleGenerateBills() {
    setGenerating(true);
    try {
      const response = await fetch("/api/billing/generate", { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Generation job failed.");
      toast.success(payload.message ?? "Monthly billing invoices successfully generated.");
      void loadBillingData(true);
      void loadOverview(overviewPeriod, true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate monthly bills.");
    } finally {
      setGenerating(false);
    }
  }

  const refreshAll = () => {
    void loadOverview(overviewPeriod, true);
    void loadBillingData(true);
    void loadScheduleConfig();
  };

  const exportReport = () => {
    if (!overview) return;
    const rows: Array<Array<string | number>> = [
      ["Billing Management Report", "", ""],
      ["Captured at", overview.capturedAt, ""],
      ["Total invoices", overview.kpis.totalInvoices, ""],
      ["Total revenue", overview.kpis.totalRevenue, ""],
      ["Collected payments", overview.kpis.collectedPayments, ""],
      ["Outstanding balance", overview.kpis.outstandingBalance, ""],
      ["Overdue accounts", overview.kpis.overdueAccounts, ""],
      ["Paid invoices", overview.billingStatus.paid, ""],
      ["Pending invoices", overview.billingStatus.pending, ""],
      ["Suspended accounts", overview.billingStatus.suspended, ""],
      ["", "", ""],
      ["Next billing date", overview.nextBilling.date ?? "—", `${overview.nextBilling.accountsDue} account(s)`],
      ["", "", ""],
      ["Plan", "Subscribers", "Share %"],
      ...overview.topPlans.map((plan) => [plan.planName, plan.subscribers, plan.pct]),
      ["", "", ""],
      ["Payment method", "Amount", "Share %"],
      ...overview.paymentMethods.map((m) => [m.label, m.amount, m.pct]),
      ["", "", ""],
      ["Customer", "Account #", "Amount due", "Status", "Due date", "Paid at"],
      ...bills.map((bill) => [
        bill.customers?.full_name ?? "",
        bill.customers?.account_number ?? "",
        Number(bill.amount_due ?? 0),
        bill.status,
        bill.due_date,
        bill.paid_at ?? "",
      ]),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `devcop-billing-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Table columns definition
  const columns = useMemo<ColumnDef<Bill>[]>(
    () => [
      {
        accessorKey: "id",
        header: "Billing ID",
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold select-all text-slate-500 dark:text-slate-400">
            {row.original.id.substring(0, 8).toUpperCase()}...
          </span>
        ),
      },
      {
        id: "accountNumber",
        header: "Account #",
        accessorFn: (row) => row.customers?.account_number ?? "-",
      },
      {
        id: "customerName",
        header: "Customer",
        accessorFn: (row) => row.customers?.full_name ?? "-",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {row.original.customers?.full_name ?? "-"}
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {row.original.customers?.pppoe_username ?? "-"}
            </span>
          </div>
        ),
      },
      {
        id: "plan",
        header: "Plan Package",
        accessorFn: (row) => row.customers?.plans?.plan_name ?? "-",
      },
      {
        accessorKey: "amount_due",
        header: "Amount Due",
        cell: ({ row }) => formatCurrency(Number(row.original.amount_due)),
      },
      {
        id: "billingPeriod",
        header: "Billing Period",
        cell: ({ row }) => {
          const b = row.original;
          const fmt = (d: string | null) =>
            d
              ? new Date(d).toLocaleDateString("en-PH", { month: "short", day: "2-digit", year: "numeric" })
              : "—";
          const start = b.status === "paid" && b.paid_at ? b.paid_at : b.billing_period_start;
          const end = b.due_date;
          return (
            <div className="flex flex-col text-xs leading-tight">
              <span className="font-semibold text-slate-700 dark:text-slate-200">{fmt(start)}</span>
              <span className="text-slate-400">→ {fmt(end)}</span>
            </div>
          );
        },
      },
      {
        id: "datePaid",
        header: "Date Paid",
        accessorFn: (row) => (row.paid_at ? row.paid_at.split("T")[0] : "-"),
        cell: ({ row }) => (
          <span
            className={
              row.original.status === "paid"
                ? "font-medium text-emerald-600 dark:text-emerald-400"
                : "text-slate-400 dark:text-slate-600"
            }
          >
            {row.original.paid_at ? row.original.paid_at.split("T")[0] : "-"}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: "reminders",
        header: "Reminders",
        cell: ({ row }) => {
          const bill = row.original;
          const emailSent = bill.reminder_sent_at;
          const smsSent = bill.sms_reminder_sent_at;
          const hasEmail = !!bill.customers?.email;
          const hasPhone =
            !!bill.customers?.contact_number && bill.customers?.contact_number !== "-";
          const isSending = sendingReminderFor === bill.id;
          const isPaid = bill.status === "paid";

          return (
            <div className="flex items-center gap-2.5">
              <div className="flex shrink-0 flex-col gap-1">
                {emailSent ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400"
                    title={`Email sent: ${new Date(emailSent).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })}`}
                  >
                    <MailCheck className="h-2.5 w-2.5" />
                    Email
                  </span>
                ) : hasEmail ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-600">
                    <MailX className="h-2.5 w-2.5" /> Email
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:border-amber-900/30 dark:bg-amber-950/10 dark:text-amber-500">
                    <MailX className="h-2.5 w-2.5" /> No Email
                  </span>
                )}

                {smsSent ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-400"
                    title={`SMS sent: ${new Date(smsSent).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })}`}
                  >
                    <MessageSquare className="h-2.5 w-2.5 text-sky-600 dark:text-sky-400" />
                    SMS
                  </span>
                ) : hasPhone ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-600">
                    <MessageSquare className="h-2.5 w-2.5 text-slate-400 dark:text-slate-600" /> SMS
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:border-amber-900/30 dark:bg-amber-950/10 dark:text-amber-500">
                    <MessageSquare className="h-2.5 w-2.5 text-amber-500" /> No Phone
                  </span>
                )}
              </div>

              {!isPaid && (
                <button
                  title={!hasEmail && !hasPhone ? "No email or phone on file" : "Send reminders"}
                  disabled={isSending || (!hasEmail && !hasPhone)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSendReminderForBill(bill);
                  }}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-all hover:border-blue-400 hover:bg-blue-50 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-blue-400 dark:hover:bg-blue-950/30 dark:hover:text-blue-400"
                >
                  {isSending ? (
                    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Action",
        cell: ({ row }) => (
          <Button
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedBill(row.original);
            }}
          >
            Details
          </Button>
        ),
      },
    ],
    [sendingReminderFor],
  );

  const initialLoading = overviewLoading && !overview;

  if (initialLoading) {
    return (
      <>
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-4 w-72" />
          </div>
          <Skeleton className="h-9 w-44" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-32 rounded-2xl" />
          ))}
        </div>
        <div className="grid gap-4 xl:grid-cols-12">
          <Skeleton className="h-80 rounded-2xl xl:col-span-5" />
          <Skeleton className="h-80 rounded-2xl xl:col-span-3" />
          <Skeleton className="h-80 rounded-2xl xl:col-span-4" />
        </div>
      </>
    );
  }

  const topMethod = overview?.paymentMethods[0] ?? null;
  const billingStatus = overview?.billingStatus;
  const statusTotal = Math.max(1, billingStatus?.total ?? 0);
  const statusItems = billingStatus
    ? [
        {
          label: "Paid",
          count: billingStatus.paid,
          pct: Math.round((billingStatus.paid / statusTotal) * 1000) / 10,
          icon: CheckCircle,
          iconClass: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300",
          valueClass: "text-emerald-600 dark:text-emerald-400",
        },
        {
          label: "Pending",
          count: billingStatus.pending,
          pct: Math.round((billingStatus.pending / statusTotal) * 1000) / 10,
          icon: Clock,
          iconClass: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300",
          valueClass: "text-amber-600 dark:text-amber-400",
        },
        {
          label: "Overdue",
          count: billingStatus.overdue,
          pct: Math.round((billingStatus.overdue / statusTotal) * 1000) / 10,
          icon: AlertCircle,
          iconClass: "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300",
          valueClass: "text-rose-600 dark:text-rose-400",
        },
        {
          label: "Suspended",
          count: billingStatus.suspended,
          pct: Math.round((billingStatus.suspended / statusTotal) * 1000) / 10,
          icon: AlertTriangle,
          iconClass: "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300",
          valueClass: "text-violet-600 dark:text-violet-400",
        },
      ]
    : [];

  const nextBilling = overview?.nextBilling;
  const nextBillingLabel = nextBilling?.date
    ? new Date(`${nextBilling.date}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";
  const topPlans = overview?.topPlans ?? [];
  const planMax = Math.max(1, ...topPlans.map((plan) => plan.subscribers));

  return (
    <>
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Billing Management
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Manage invoices, payments and billing operations
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <CalendarDays className="h-4 w-4 text-slate-400" />
            {overview ? formatDateRange(overview.rangeStart, overview.rangeEnd) : "—"}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={refreshAll}
            disabled={refreshing}
            aria-label="Refresh billing data"
            title="Refresh billing data"
            className="h-9 w-9"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
          <Button
            variant="outline"
            onClick={() => void handleSendReminders()}
            disabled={sendingReminders || billsLoading}
            className="h-9 gap-2 border-amber-300 text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-950/30"
          >
            <Send className={cn("h-4 w-4", sendingReminders && "animate-pulse")} />
            {sendingReminders ? "Sending..." : "Send Now"}
          </Button>
          <Button
            onClick={exportReport}
            disabled={!overview}
            className="h-9 bg-blue-600 px-4 text-xs font-semibold shadow-sm hover:bg-blue-700"
          >
            <Download className="h-4 w-4" /> Export Report
          </Button>
        </div>
      </div>

      {overview ? (
        <>
          {/* ── KPI row ──────────────────────────────────────────────────── */}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <KpiCard
              label="Total Invoices"
              value={overview.kpis.totalInvoices}
              icon={Receipt}
              tone="blue"
              change={overview.kpis.invoicesChangePct}
              detail="from last month"
              sparkline={overview.trends.invoices}
            />
            <KpiCard
              label="Total Revenue"
              value={peso(overview.kpis.totalRevenue)}
              icon={Wallet}
              tone="emerald"
              change={overview.kpis.revenueChangePct}
              detail="from last month"
              sparkline={overview.trends.revenue}
            />
            <KpiCard
              label="Collected Payments"
              value={peso(overview.kpis.collectedPayments)}
              icon={CreditCard}
              tone="violet"
              change={overview.kpis.collectedChangePct}
              detail="from last month"
              sparkline={overview.trends.collected}
            />
            <KpiCard
              label="Outstanding Balance"
              value={peso(overview.kpis.outstandingBalance)}
              icon={Clock}
              tone="amber"
              change={overview.kpis.outstandingChangePct}
              detail="from last month"
              sparkline={overview.trends.outstanding}
            />
            <KpiCard
              label="Overdue Accounts"
              value={overview.kpis.overdueAccounts}
              icon={AlertTriangle}
              tone="rose"
              detail={`${overview.billingStatus.pending} unpaid invoice${overview.billingStatus.pending === 1 ? "" : "s"}`}
              sparkline={overview.trends.overdue}
            />
          </section>

          {/* ── Revenue / methods / recent payments ──────────────────────── */}
          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="flex flex-col xl:col-span-5">
              <PanelHeader
                icon={BarChart3}
                title="Revenue Overview"
                action={
                  <div className="flex items-center gap-1 rounded-full bg-slate-100 p-1 dark:bg-slate-900">
                    {PERIOD_TABS.map((tab) => (
                      <button
                        key={tab.value}
                        onClick={() => setOverviewPeriod(tab.value)}
                        className={cn(
                          "rounded-full px-3 py-1 text-[11px] font-semibold transition",
                          overviewPeriod === tab.value
                            ? "bg-blue-600 text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                }
              />
              <div className="px-5 pb-5 pt-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white">
                    {peso(overview.revenue.total)}
                  </span>
                  {overview.revenue.changePct !== null ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-0.5 text-xs font-semibold",
                        overview.revenue.changePct >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {overview.revenue.changePct >= 0 ? (
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowDownRight className="h-3.5 w-3.5" />
                      )}
                      {Math.abs(overview.revenue.changePct)}%
                    </span>
                  ) : null}
                  <span className="text-[11px] text-slate-500">vs previous period</span>
                </div>
                <div className="mt-3 h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={overview.revenue.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="billingRevenueFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#2563eb" stopOpacity={0.28} />
                          <stop offset="100%" stopColor="#2563eb" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                        minTickGap={24}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: "#64748b" }}
                        tickLine={false}
                        axisLine={false}
                        width={48}
                        tickFormatter={(value: number) => compactPeso(value)}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={{ color: "#94a3b8" }}
                        formatter={(value, name) => [peso(Number(value)), name === "revenue" ? "Revenue" : "Pending"]}
                      />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        stroke="#2563eb"
                        strokeWidth={2}
                        fill="url(#billingRevenueFill)"
                        dot={{ r: 2.5, fill: "#2563eb", strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                {overview.revenue.pendingTotal > 0 ? (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Pending payments in this period: {peso(overview.revenue.pendingTotal)}
                  </p>
                ) : null}
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-3">
              <PanelHeader icon={CreditCard} title="Payment Methods" />
              <div className="flex flex-1 flex-col px-5 pb-5 pt-3">
                {overview.paymentMethods.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    No paid payments recorded yet.
                  </p>
                ) : (
                  <>
                    <div className="relative mx-auto h-40 w-40">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={overview.paymentMethods}
                            dataKey="amount"
                            nameKey="label"
                            innerRadius={50}
                            outerRadius={72}
                            paddingAngle={2}
                            strokeWidth={0}
                          >
                            {overview.paymentMethods.map((method, index) => (
                              <Cell
                                key={method.key}
                                fill={METHOD_DOT_COLORS[method.key] ?? METHOD_COLORS[index % METHOD_COLORS.length]}
                              />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                          {topMethod ? `${topMethod.pct}%` : "—"}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500">
                          {topMethod?.label ?? "No data"}
                        </span>
                      </div>
                    </div>
                    <div className="mt-4 space-y-2 text-xs">
                      {overview.paymentMethods.map((method, index) => (
                        <div key={method.key} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2 text-slate-600 dark:text-slate-300">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor:
                                  METHOD_DOT_COLORS[method.key] ?? METHOD_COLORS[index % METHOD_COLORS.length],
                              }}
                            />
                            <span className="truncate">{method.label}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                              {method.pct}%
                            </span>
                            <span className="ml-2 text-[10px] text-slate-400">{method.count} paid</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </Card>

            <Card className="flex flex-col xl:col-span-4">
              <PanelHeader
                icon={Receipt}
                title="Recent Payments"
                action={
                  <Link
                    href="/admin/payments"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
                  >
                    View All <ChevronRight className="h-3 w-3" />
                  </Link>
                }
              />
              <div className="flex-1 overflow-x-auto px-2 pb-3 pt-2">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentPayments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-10 text-center text-slate-500">
                          No payment transactions yet.
                        </td>
                      </tr>
                    ) : (
                      overview.recentPayments.slice(0, 6).map((payment) => (
                        <tr key={payment.id} className="border-t border-slate-100 dark:border-slate-800/70">
                          <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-slate-500">
                            {formatShortDate(payment.date)}
                          </td>
                          <td className="max-w-[130px] truncate px-3 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                            {payment.customerName}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                            {peso(payment.amount)}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{
                                  backgroundColor:
                                    METHOD_DOT_COLORS[
                                      payment.method.toLowerCase().replace(/\s+/g, "_")
                                    ] ?? "#64748b",
                                }}
                              />
                              {payment.method}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={cn(
                                "inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold",
                                paymentStatusStyles[payment.status],
                              )}
                            >
                              {paymentStatusLabels[payment.status]}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          {/* ── Billing status / top plans / next billing ────────────────── */}
          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="xl:col-span-4">
              <PanelHeader icon={TrendingUp} title="Billing Status" />
              <div className="grid grid-cols-2 gap-3 p-5 pt-3">
                {statusItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-200/70 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/40"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                            item.iconClass,
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
                          <p className="text-lg font-bold leading-tight tabular-nums text-slate-900 dark:text-white">
                            {item.count}
                          </p>
                        </div>
                      </div>
                      <p className={cn("mt-2 text-[11px] font-semibold", item.valueClass)}>
                        {item.pct}% of invoices
                      </p>
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card className="xl:col-span-5">
              <PanelHeader icon={BarChart3} title="Top Plans" />
              <div className="space-y-3 p-5 pt-3">
                {topPlans.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">No subscription plans yet.</p>
                ) : (
                  topPlans.map((plan, index) => (
                    <div key={`${plan.planName}-${index}`} className="flex items-center gap-3">
                      <div className="w-28 shrink-0 truncate">
                        <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {plan.speed ?? plan.planName}
                        </p>
                        <p className="truncate text-[10px] text-slate-400">{plan.planName}</p>
                      </div>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            index === 0
                              ? "bg-blue-600"
                              : index === 1
                                ? "bg-indigo-500"
                                : index === 2
                                  ? "bg-violet-500"
                                  : "bg-slate-300 dark:bg-slate-600",
                          )}
                          style={{ width: `${Math.max(4, Math.round((plan.subscribers / planMax) * 100))}%` }}
                        />
                      </div>
                      <span className="w-24 shrink-0 text-right text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                        <strong className="font-bold text-slate-900 dark:text-white">
                          {plan.subscribers}
                        </strong>{" "}
                        ({plan.pct}%)
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <div className="flex flex-col justify-between rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-sky-50 p-5 dark:border-blue-900/50 dark:from-blue-950/40 dark:to-slate-950 xl:col-span-3">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/30">
                  <CalendarDays className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700/70 dark:text-blue-300/70">
                    Next Billing Date
                  </p>
                  <p className="mt-1 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {nextBillingLabel}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    {nextBilling?.date
                      ? `in ${nextBilling.daysUntil} day${nextBilling.daysUntil === 1 ? "" : "s"} · ${nextBilling.accountsDue} account${nextBilling.accountsDue === 1 ? "" : "s"} due`
                      : "No upcoming due dates"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => document.getElementById("billing-records")?.scrollIntoView({ behavior: "smooth" })}
                className="mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
              >
                View Billing Records <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            The billing overview could not be loaded.
          </span>
          <Button variant="outline" size="sm" onClick={() => void loadOverview(overviewPeriod)}>
            <RefreshCw className="h-3.5 w-3.5" /> Try again
          </Button>
        </div>
      )}

      {/* ── Auto-Reminder Schedule Panel ─────────────────────────────── */}
      <Card className="border-2 border-dashed border-violet-200 bg-violet-50/30 dark:border-violet-800/50 dark:bg-violet-950/10">
        <div
          className="flex cursor-pointer select-none items-center justify-between px-6 py-4"
          onClick={() => setScheduleExpanded((p) => !p)}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-100 dark:bg-violet-900/40">
              <Bell className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Auto-Reminder Schedule</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {scheduleConfig.enabled
                  ? `● Enabled — runs daily at ${String(scheduleConfig.hour).padStart(2, "0")}:${String(scheduleConfig.minute).padStart(2, "0")} PHT, ${scheduleConfig.daysBeforeDue} day(s) before due`
                  : "○ Disabled — reminders are manual only"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {scheduleConfig.enabled && (
              <span className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-100 px-2.5 py-1 text-[10px] font-bold text-violet-700 dark:border-violet-800 dark:bg-violet-900/40 dark:text-violet-300">
                <Zap className="h-2.5 w-2.5" /> AUTO
              </span>
            )}
            {scheduleExpanded ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </div>
        </div>

        {scheduleExpanded && (
          <div className="border-t border-violet-200/60 px-6 pb-6 pt-4 dark:border-violet-800/40">
            {scheduleLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-400">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-400 border-t-transparent" />
                Loading schedule...
              </div>
            ) : (
              <div className="space-y-5">
                <label className="flex cursor-pointer items-center gap-3">
                  <div
                    role="switch"
                    aria-checked={editSchedule.enabled}
                    onClick={() => setEditSchedule((p) => ({ ...p, enabled: !p.enabled }))}
                    className={`relative inline-flex h-6 w-11 cursor-pointer items-center rounded-full transition-colors ${
                      editSchedule.enabled ? "bg-violet-600" : "bg-slate-200 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        editSchedule.enabled ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </div>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    {editSchedule.enabled ? "Auto-send enabled" : "Auto-send disabled"}
                  </span>
                </label>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Send Time (PHT)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="schedule-hour"
                        type="number"
                        min={0}
                        max={23}
                        value={editSchedule.hour}
                        onChange={(e) =>
                          setEditSchedule((p) => ({
                            ...p,
                            hour: Math.min(23, Math.max(0, Number(e.target.value))),
                          }))
                        }
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center font-mono text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="font-bold text-slate-400">:</span>
                      <input
                        id="schedule-minute"
                        type="number"
                        min={0}
                        max={59}
                        value={editSchedule.minute}
                        onChange={(e) =>
                          setEditSchedule((p) => ({
                            ...p,
                            minute: Math.min(59, Math.max(0, Number(e.target.value))),
                          }))
                        }
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center font-mono text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Days Before Due
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="schedule-days"
                        type="number"
                        min={1}
                        max={30}
                        value={editSchedule.daysBeforeDue}
                        onChange={(e) =>
                          setEditSchedule((p) => ({
                            ...p,
                            daysBeforeDue: Math.min(30, Math.max(1, Number(e.target.value))),
                          }))
                        }
                        className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center font-mono text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="text-xs text-slate-500">days</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-500">Channels</label>
                    <div className="flex flex-col gap-2">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={editSchedule.channels.includes("email")}
                          onChange={(e) =>
                            setEditSchedule((p) => ({
                              ...p,
                              channels: e.target.checked
                                ? [...new Set([...p.channels, "email"])]
                                : p.channels.filter((c) => c !== "email"),
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500 dark:border-slate-700"
                        />
                        <span className="flex items-center gap-1 text-sm text-slate-700 dark:text-slate-300">
                          <Mail className="h-3.5 w-3.5 text-slate-400" /> Email
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={editSchedule.channels.includes("sms")}
                          onChange={(e) =>
                            setEditSchedule((p) => ({
                              ...p,
                              channels: e.target.checked
                                ? [...new Set([...p.channels, "sms"])]
                                : p.channels.filter((c) => c !== "sms"),
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500 dark:border-slate-700"
                        />
                        <span className="flex items-center gap-1 text-sm text-slate-700 dark:text-slate-300">
                          <MessageSquare className="h-3.5 w-3.5 text-slate-400" /> SMS
                        </span>
                      </label>
                    </div>
                  </div>
                </div>

                {scheduleConfig.lastRunAt && (
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/40">
                    <Info className="h-3.5 w-3.5 flex-shrink-0 text-slate-400" />
                    <span>
                      Last auto-run:{" "}
                      <strong className="text-slate-700 dark:text-slate-300">
                        {new Date(scheduleConfig.lastRunAt).toLocaleString("en-PH", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </strong>
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    className="gap-2 bg-violet-600 text-white hover:bg-violet-700"
                    disabled={scheduleSaving || editSchedule.channels.length === 0}
                    onClick={() => void saveSchedule()}
                  >
                    {scheduleSaving ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/50 border-t-white" />
                    ) : (
                      <Settings2 className="h-4 w-4" />
                    )}
                    {scheduleSaving ? "Saving..." : "Save Schedule"}
                  </Button>
                  <Button
                    variant="outline"
                    className="gap-2 border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-950/30"
                    disabled={sendingReminders}
                    onClick={() => void handleSendReminders()}
                  >
                    <Send className={`h-4 w-4 ${sendingReminders ? "animate-pulse" : ""}`} />
                    {sendingReminders ? "Sending..." : "Run Now"}
                  </Button>
                  <Button variant="outline" className="gap-2" disabled={generating} onClick={() => void handleGenerateBills()}>
                    <Receipt className="h-4 w-4" />
                    {generating ? "Generating..." : "Generate Bills"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* ── Billing Records Grid ─────────────────────────────────────── */}
      <Card id="billing-records" className="scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Customer Due Dates &amp; Reminders
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Live subscriber due-date registry. Click &apos;Details&apos; to view payment history logs,
              PPPoE status, and dispatch reminders.
            </p>
          </div>
        </div>
        <div className="p-5 pt-3">
          {billsLoading && bills.length === 0 ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full rounded-xl" />
              ))}
            </div>
          ) : (
            <DataTable columns={columns} data={bills} searchPlaceholder="Search customers..." />
          )}
        </div>
      </Card>

      {/* ── Slide-out Customer Details Drawer ─────────────────────────── */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 flex justify-end overflow-hidden" aria-modal="true" role="dialog">
          <div
            className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm transition-opacity"
            onClick={() => setSelectedBill(null)}
          />
          <div className="relative flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl transition-transform duration-300 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-5 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10 text-blue-500">
                  <Receipt className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold leading-tight text-slate-950 dark:text-white">
                    Invoice Details
                  </h2>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">{selectedBill.id}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={selectedBill.status} />
                <Button variant="ghost" size="icon" className="rounded-full" onClick={() => setSelectedBill(null)}>
                  <X className="h-5 w-5" />
                </Button>
              </div>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              <div className="space-y-4 rounded-2xl border border-slate-100 bg-slate-50 p-5 dark:border-slate-800/40 dark:bg-slate-900/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">Monthly Amount Billed</span>
                  <span className="text-2xl font-black text-slate-900 dark:text-white">
                    {formatCurrency(Number(selectedBill.amount_due))}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-4 border-t border-slate-200/50 pt-3 text-xs dark:border-slate-800/50">
                  <div>
                    <span className="block text-slate-400">Billing Period</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {selectedBill.status === "paid" && selectedBill.paid_at
                        ? new Date(selectedBill.paid_at).toLocaleDateString("en-PH", {
                            month: "short",
                            day: "2-digit",
                            year: "numeric",
                          })
                        : new Date(selectedBill.billing_period_start).toLocaleDateString("en-PH", {
                            month: "short",
                            day: "2-digit",
                            year: "numeric",
                          })}{" "}
                      to{" "}
                      {new Date(selectedBill.due_date).toLocaleDateString("en-PH", {
                        month: "short",
                        day: "2-digit",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-400">Due Date</span>
                    <span className="font-semibold text-rose-500">{selectedBill.due_date}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <User className="h-3.5 w-3.5 text-slate-500" />
                  Customer Information
                </h3>
                <div className="space-y-3 rounded-2xl border border-slate-200/70 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-950">
                  <DrawerRow label="Full Name" value={selectedBill.customers?.full_name ?? "-"} />
                  <DrawerRow label="Account Number" value={selectedBill.customers?.account_number ?? "-"} />
                  <div className="flex justify-between border-b border-slate-100 py-1 dark:border-slate-900">
                    <span className="text-slate-400">PPPoE Username</span>
                    <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                      {selectedBill.customers?.pppoe_username ?? "-"}
                    </span>
                  </div>
                  <DrawerRow
                    label="Billing Plan"
                    value={`${selectedBill.customers?.plans?.plan_name ?? "-"} (${selectedBill.customers?.plans?.speed ?? "-"})`}
                    last
                  />
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Send className="h-3.5 w-3.5 text-slate-500" />
                  Notifications &amp; Reminders
                </h3>
                <div className="space-y-3 rounded-2xl border border-slate-200/70 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-950">
                  <div className="flex items-center justify-between border-b border-slate-100 py-1 dark:border-slate-900">
                    <span className="flex items-center gap-1 text-slate-400">
                      <Mail className="h-3.5 w-3.5" /> Email
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {selectedBill.customers?.email ?? <span className="italic text-amber-500">No email</span>}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-1 pb-2 dark:border-slate-900">
                    <span className="text-slate-400">Email Status</span>
                    {selectedBill.reminder_sent_at ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                        <MailCheck className="h-3.5 w-3.5" /> Sent:{" "}
                        {new Date(selectedBill.reminder_sent_at).toLocaleString("en-PH", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <MailX className="h-3.5 w-3.5" /> Not sent
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-1 pt-1 dark:border-slate-900">
                    <span className="flex items-center gap-1 text-slate-400">
                      <MessageSquare className="h-3.5 w-3.5" /> SMS (httpSMS)
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {selectedBill.customers?.contact_number &&
                      selectedBill.customers.contact_number !== "-" ? (
                        selectedBill.customers.contact_number
                      ) : (
                        <span className="italic text-amber-500">No contact number</span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1 pt-1">
                    <span className="text-slate-400">SMS Status</span>
                    {selectedBill.sms_reminder_sent_at ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-sky-600 dark:text-sky-400">
                        <MessageSquare className="h-3.5 w-3.5" /> Sent:{" "}
                        {new Date(selectedBill.sms_reminder_sent_at).toLocaleString("en-PH", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <MessageSquare className="h-3.5 w-3.5 text-slate-400" /> Not sent
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <CreditCard className="h-3.5 w-3.5 text-slate-500" />
                  Payment Reconciliation History
                </h3>
                {selectedBill.status === "paid" ? (
                  <div className="space-y-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-xs">
                    {selectedBill.payments && selectedBill.payments.length > 0 ? (
                      (() => {
                        const pay =
                          selectedBill.payments.find((p) => p.status === "verified") ||
                          selectedBill.payments[0];
                        let timingMessage = "Paid on time";
                        const dueTime = new Date(selectedBill.due_date).getTime();
                        const paidTime = new Date(pay.submitted_at).getTime();
                        const daysDiff = Math.round((paidTime - dueTime) / (1000 * 60 * 60 * 24));
                        if (daysDiff < 0) {
                          timingMessage = `Paid ${Math.abs(daysDiff)} days BEFORE due date`;
                        } else if (daysDiff > 0) {
                          timingMessage = `Paid ${daysDiff} days OVERDUE`;
                        }
                        return (
                          <>
                            <div className="flex justify-between border-b border-emerald-500/10 py-1">
                              <span className="text-slate-400">Receipt Amount</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                {formatCurrency(pay.amount_paid)}
                              </span>
                            </div>
                            <div className="flex justify-between border-b border-emerald-500/10 py-1">
                              <span className="text-slate-400">Payment Gateway</span>
                              <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">
                                {pay.method}
                              </span>
                            </div>
                            <div className="flex justify-between border-b border-emerald-500/10 py-1">
                              <span className="text-slate-400">Reference Number</span>
                              <span className="select-all font-mono font-semibold text-slate-800 dark:text-slate-200">
                                {pay.reference_number ?? "N/A"}
                              </span>
                            </div>
                            <div className="flex justify-between border-b border-emerald-500/10 py-1">
                              <span className="text-slate-400">Submission Date</span>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {new Date(pay.submitted_at).toLocaleString("en-PH", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </span>
                            </div>
                            <div className="flex justify-between border-b border-emerald-500/10 py-1">
                              <span className="text-slate-400">Turnaround Speed</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                {timingMessage}
                              </span>
                            </div>
                            <div className="flex justify-between py-1">
                              <span className="text-slate-400">Verification Audit</span>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {new Date(pay.reviewed_at).toLocaleString("en-PH", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </span>
                            </div>
                          </>
                        );
                      })()
                    ) : (
                      <p className="py-1 text-slate-500">
                        Reconciliation marked paid manually (no transaction receipts).
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200/50 bg-slate-50 p-6 text-center text-xs text-slate-500 dark:border-slate-800/40 dark:bg-slate-900/40">
                    <Clock className="h-5 w-5 text-slate-400" />
                    <span>No verified payment transaction logs registered for this bill yet.</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/20">
              <div className="flex items-center gap-2">
                {selectedBill.status !== "paid" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      sendingReminderFor === selectedBill.id ||
                      (!selectedBill.customers?.email &&
                        (!selectedBill.customers?.contact_number ||
                          selectedBill.customers?.contact_number === "-"))
                    }
                    title={
                      !selectedBill.customers?.email &&
                      (!selectedBill.customers?.contact_number ||
                        selectedBill.customers?.contact_number === "-")
                        ? "No email or phone on file"
                        : "Send reminders"
                    }
                    onClick={() => void handleSendReminderForBill(selectedBill)}
                    className="gap-2 border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-400 dark:hover:bg-blue-950/30"
                  >
                    {sendingReminderFor === selectedBill.id ? (
                      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    {sendingReminderFor === selectedBill.id ? "Sending..." : "Send Reminders"}
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => toast.success("PDF invoice download queued.")}>
                  <Printer className="mr-2 h-4 w-4" /> Invoice PDF
                </Button>
                {selectedBill.status !== "paid" && (
                  <Button
                    size="sm"
                    onClick={() => {
                      toast.success(`Due date extension queued for ${selectedBill.customers?.full_name}`);
                    }}
                  >
                    <CalendarClock className="mr-2 h-4 w-4" /> Extend Due Date
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Email & SMS Reminder Confirmation Modal ─────────────────── */}
      {confirmBill && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
        >
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setConfirmBill(null)} />
          <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200/80 animate-in fade-in zoom-in-95 duration-200 dark:bg-slate-900 dark:ring-slate-800">
            <div className="bg-gradient-to-br from-blue-600 to-blue-700 px-6 py-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20">
                    <Send className="h-5 w-5 text-white" />
                  </div>
                  <div>
                    <h2 id="confirm-modal-title" className="text-base font-bold text-white">
                      Send Billing Reminder
                    </h2>
                    <p className="mt-0.5 text-xs text-blue-100">Select reminder channels</p>
                  </div>
                </div>
                <button
                  onClick={() => setConfirmBill(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[80vh] space-y-4 overflow-y-auto px-6 py-5">
              {(confirmBill.reminder_sent_at || confirmBill.sms_reminder_sent_at) && (
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-slate-400" />
                  <div>
                    <span className="block font-semibold text-slate-700 dark:text-slate-300">
                      Previously sent:
                    </span>
                    {confirmBill.reminder_sent_at && (
                      <span className="mt-0.5 block">
                        • Email:{" "}
                        <strong>
                          {new Date(confirmBill.reminder_sent_at).toLocaleString("en-PH", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </strong>
                      </span>
                    )}
                    {confirmBill.sms_reminder_sent_at && (
                      <span className="mt-0.5 block">
                        • SMS:{" "}
                        <strong>
                          {new Date(confirmBill.sms_reminder_sent_at).toLocaleString("en-PH", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="overflow-hidden rounded-xl border border-slate-200 text-xs dark:border-slate-800">
                <div className="bg-slate-50 px-4 py-2 font-bold uppercase tracking-wider text-slate-400 dark:bg-slate-800/50">
                  Customer Details
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-500">Name</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {confirmBill.customers?.full_name ?? "—"}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-500">Account #</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {confirmBill.customers?.account_number ?? "—"}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-500">Amount Due</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {formatCurrency(Number(confirmBill.amount_due))}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2">
                    <span className="text-slate-500">Due Date</span>
                    <span className="font-semibold text-red-600 dark:text-red-400">
                      {confirmBill.due_date}
                    </span>
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 text-xs dark:border-slate-800">
                <div className="bg-slate-50 px-4 py-2 font-bold uppercase tracking-wider text-slate-400 dark:bg-slate-800/50">
                  Choose Channels to Send
                </div>
                <div className="space-y-4 p-4">
                  <label className="flex cursor-pointer select-none items-start gap-3">
                    <input
                      type="checkbox"
                      checked={sendEmailChannel}
                      disabled={!confirmBill.customers?.email}
                      onChange={(e) => setSendEmailChannel(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40 dark:border-slate-700"
                    />
                    <div className="flex flex-col">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                        <Mail className="h-3.5 w-3.5 text-slate-500" /> Email Notification
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-400">
                        {confirmBill.customers?.email ? (
                          `Deliver to: ${confirmBill.customers.email}`
                        ) : (
                          <span className="italic text-amber-500">No email address on file</span>
                        )}
                      </span>
                    </div>
                  </label>

                  <div className="my-2 border-t border-slate-100 dark:border-slate-800" />

                  <label className="flex cursor-pointer select-none items-start gap-3">
                    <input
                      type="checkbox"
                      checked={sendSmsChannel}
                      disabled={
                        !confirmBill.customers?.contact_number ||
                        confirmBill.customers?.contact_number === "-"
                      }
                      onChange={(e) => setSendSmsChannel(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40 dark:border-slate-700"
                    />
                    <div className="flex flex-col">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                        <MessageSquare className="h-3.5 w-3.5 text-slate-500" /> SMS Notification (httpSMS)
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-400">
                        {confirmBill.customers?.contact_number &&
                        confirmBill.customers.contact_number !== "-" ? (
                          `Deliver to: ${confirmBill.customers.contact_number}`
                        ) : (
                          <span className="italic text-amber-500">No contact number on file</span>
                        )}
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 border-t border-slate-100 bg-slate-50/50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950/30">
              <Button variant="outline" className="flex-1" onClick={() => setConfirmBill(null)}>
                Cancel
              </Button>
              <Button
                className="flex-1 gap-2 bg-blue-600 text-white hover:bg-blue-700"
                onClick={() => void confirmAndSend()}
                disabled={!sendEmailChannel && !sendSmsChannel}
              >
                <Send className="h-4 w-4" /> Send Reminder(s)
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DrawerRow({
  label,
  value,
  last = false,
}: {
  label: string;
  value: string;
  last?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex justify-between py-1",
        !last && "border-b border-slate-100 dark:border-slate-900",
      )}
    >
      <span className="text-slate-400">{label}</span>
      <span className="font-semibold text-slate-800 dark:text-slate-200">{value}</span>
    </div>
  );
}
