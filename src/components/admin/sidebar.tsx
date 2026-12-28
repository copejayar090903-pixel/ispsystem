"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Gauge,
  LayoutDashboard,
  LogOut,
  MapPin,
  Network,
  Radio,
  ReceiptText,
  Router,
  Settings,
  Signal,
  Ticket,
  UserCog,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { cn } from "@/src/lib/utils";
import { Button } from "@/src/components/ui/button";

type SidebarItem = {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badgeKey?: "overdue" | "pendingPayments" | "pendingReminders" | "online";
};

const mainItems: SidebarItem[] = [
  { href: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/billing", label: "Billing Management", icon: ReceiptText, badgeKey: "pendingReminders" },
  { href: "/admin/customers", label: "Customer Accounts", icon: Users, badgeKey: "overdue" },
  { href: "/admin/pppoe", label: "PPPoE Management", icon: Wifi, badgeKey: "online" },
  { href: "/admin/mikrotik", label: "MikroTik Management", icon: Router },
  { href: "/admin/olt", label: "OLT Management", icon: Signal },
  { href: "/admin/onu", label: "OLT & ONU Manager", icon: Network },
  { href: "/admin/acs", label: "GenieACS / TR-069", icon: Radio },
  { href: "/admin/fiber-map", label: "Fiber Map / GIS", icon: MapPin },
  { href: "/admin/network", label: "Network Monitoring", icon: Activity },
  { href: "/admin/bandwidth", label: "Bandwidth Analytics", icon: Gauge },
  { href: "/admin/payments", label: "Payment Management", icon: CreditCard, badgeKey: "pendingPayments" },
  { href: "/admin/renewals", label: "Service Requests / Tickets", icon: Ticket },
  { href: "/admin/reports", label: "Reports & Analytics", icon: BarChart3 },
  { href: "/admin/settings", label: "Staff Management", icon: UserCog },
  { href: "/admin/settings", label: "System Settings", icon: Settings },
];

const secondaryItems: SidebarItem[] = [
  { href: "/admin/plans", label: "Subscription Plans", icon: ReceiptText },
  { href: "/admin/logs", label: "Activity Logs", icon: Bell },
  { href: "/admin/test-connection", label: "Connection Test", icon: Network },
];

type Notifications = {
  overdueCustomers: number;
  pendingReminders: number;
  newPayments: number;
  deadlineCount: number;
};

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [activeCount, setActiveCount] = useState<number | null>(null);
  const [health, setHealth] = useState<"healthy" | "warning" | "critical" | "checking">("checking");
  const [notifications, setNotifications] = useState<Notifications>({
    overdueCustomers: 0,
    pendingReminders: 0,
    newPayments: 0,
    deadlineCount: 0,
  });

  const handleSignOut = async () => {
    try {
      await fetch("/api/admin/login", { method: "DELETE" });
      document.cookie = "admin_logged_in=; Path=/; Max-Age=0; SameSite=Lax";
      toast.success("Signed out successfully.");
      router.push("/");
      router.refresh();
    } catch {
      toast.error("Failed to sign out.");
    }
  };

  useEffect(() => {
    async function fetchActiveCount() {
      try {
        const res = await fetch("/api/mikrotik/active", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.sessions)) setActiveCount(data.sessions.length);
        }
      } catch {
        // ignore
      }
    }
    async function fetchNotifications() {
      try {
        const res = await fetch("/api/admin/notifications", { cache: "no-store" });
        if (res.ok) setNotifications(await res.json());
      } catch {
        // ignore
      }
    }
    async function fetchHealth() {
      try {
        const res = await fetch("/api/network/health", { cache: "no-store" });
        if (!res.ok) {
          setHealth("critical");
          return;
        }
        const data = await res.json();
        if (data.router === "online" && (data.olt === "online" || data.olt === "not_configured")) {
          setHealth("healthy");
        } else if (data.router === "online" || data.olt === "online") {
          setHealth("warning");
        } else {
          setHealth("critical");
        }
      } catch {
        setHealth("critical");
      }
    }

    void fetchActiveCount();
    void fetchNotifications();
    void fetchHealth();
    const interval = setInterval(() => {
      void fetchActiveCount();
      void fetchNotifications();
      void fetchHealth();
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const badgeFor = (item: SidebarItem) => {
    if (item.badgeKey === "overdue" && notifications.overdueCustomers > 0) {
      return { text: String(notifications.overdueCustomers), tone: "bg-rose-100 text-rose-700" };
    }
    if (item.badgeKey === "pendingPayments" && notifications.newPayments > 0) {
      return { text: String(notifications.newPayments), tone: "bg-blue-100 text-blue-700" };
    }
    if (item.badgeKey === "pendingReminders" && notifications.pendingReminders > 0) {
      return { text: String(notifications.pendingReminders), tone: "bg-amber-100 text-amber-700" };
    }
    if (item.badgeKey === "online" && activeCount !== null) {
      return { text: `${activeCount}`, tone: "bg-emerald-100 text-emerald-700" };
    }
    return null;
  };

  const healthMeta =
    health === "healthy"
      ? { textClass: "text-emerald-700", title: "System Online", sub: "All systems operational" }
      : health === "warning"
        ? { textClass: "text-amber-700", title: "System Warning", sub: "Check device status" }
        : health === "critical"
          ? { textClass: "text-rose-700", title: "System Offline", sub: "Some services are down" }
          : { textClass: "text-slate-500", title: "Checking...", sub: "Loading status" };

  const isActive = (item: SidebarItem) =>
    item.href === "/admin/settings"
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <aside
      className={cn(
        "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white shadow-xl shadow-slate-200/40 transition-transform duration-300 dark:border-slate-800 dark:bg-slate-950",
        open ? "translate-x-0" : "-translate-x-full",
      )}
    >
      <div className="flex h-[72px] items-center justify-between border-b border-slate-100 px-5 dark:border-slate-800">
        <Link href="/admin/dashboard" className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <Wifi className="h-6 w-6" />
          </span>
          <span className="leading-tight">
            <span className="block text-[17px] font-extrabold tracking-tight text-slate-900 dark:text-white">
              DevCop <span className="text-blue-600">ISP</span>
            </span>
            <span className="block text-[11px] font-medium text-slate-500">
              Management System
            </span>
          </span>
        </Link>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={onClose}
          aria-label="Close sidebar"
        >
          <X className="h-5 w-5" />
        </Button>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
        <p className="px-3 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Operations
        </p>
        {mainItems.map((item, index) => {
          const Icon = item.icon;
          const active = isActive(item);
          const badge = badgeFor(item);
          return (
            <Link
              key={`${item.href}-${item.label}-${index}`}
              href={item.href}
              onClick={onClose}
              className={cn(
                "group flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition",
                active
                  ? "bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-500/25"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white",
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-slate-400 group-hover:text-blue-600")} />
                <span className="truncate">{item.label}</span>
              </span>
              {badge ? (
                <span
                  className={cn(
                    "ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                    active ? "bg-white/20 text-white" : badge.tone,
                  )}
                >
                  {badge.text}
                </span>
              ) : null}
            </Link>
          );
        })}

        <p className="px-3 pb-1.5 pt-4 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Tools
        </p>
        {secondaryItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={cn(
                "group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition",
                active
                  ? "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900",
              )}
            >
              <Icon className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-blue-600" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-2.5 border-t border-slate-100 p-3 dark:border-slate-800">
        <div
          className={cn(
            "flex items-center gap-2.5 rounded-xl border px-3 py-2.5",
            health === "healthy"
              ? "border-emerald-200 bg-emerald-50"
              : health === "warning"
                ? "border-amber-200 bg-amber-50"
                : "border-rose-200 bg-rose-50",
          )}
        >
          <CheckCircle2 className={cn("h-5 w-5 shrink-0", healthMeta.textClass)} />
          <span className="min-w-0">
            <span className={cn("block text-xs font-bold", healthMeta.textClass)}>
              {healthMeta.title}
            </span>
            <span className="block truncate text-[10px] text-slate-500">{healthMeta.sub}</span>
          </span>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl px-1 py-1.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-sky-400 text-[11px] font-bold text-white">
            JC
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-bold text-slate-900 dark:text-white">Jay-ar Cope</span>
            <span className="block truncate text-[10px] text-slate-500">Administrator</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        </div>

        <button
          onClick={() => void handleSignOut()}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-rose-600"
        >
          <LogOut className="h-4 w-4" />
          Logout
        </button>
      </div>
    </aside>
  );
}
