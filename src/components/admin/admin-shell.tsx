"use client";

import { Bell, Menu, Search, Loader2 } from "lucide-react";
import { useState, useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/src/lib/utils";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { ThemeToggle } from "@/src/components/admin/theme-toggle";
import { Sidebar } from "@/src/components/admin/sidebar";

export function AdminShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const pathname = usePathname();
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [notifCounts, setNotifCounts] = useState<{
    overdueCustomers: number;
    pendingReminders: number;
    newPayments: number;
    deadlineCount: number;
  }>({
    overdueCustomers: 0,
    pendingReminders: 0,
    newPayments: 0,
    deadlineCount: 0,
  });

  useEffect(() => {
    if (pathname === "/admin/login") {
      setLoading(false);
      return;
    }

    const hasCookie = document.cookie.includes("admin_logged_in=true");
    if (!hasCookie) {
      router.replace("/admin/login");
    } else {
      setAuthorized(true);
      setLoading(false);
    }
  }, [pathname, router]);

  useEffect(() => {
    if (pathname === "/admin/login") return;

    async function loadNotifs() {
      try {
        const res = await fetch("/api/admin/notifications", { cache: "no-store" });
        if (res.ok) setNotifCounts(await res.json());
      } catch {
        // ignore
      }
    }
    void loadNotifs();
    const interval = setInterval(() => void loadNotifs(), 20000);
    return () => clearInterval(interval);
  }, [pathname]);

  // Collapse sidebar on small screens by default.
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) setOpen(false);
  }, []);

  const totalAlerts =
    notifCounts.overdueCustomers +
    notifCounts.pendingReminders +
    notifCounts.newPayments +
    notifCounts.deadlineCount;

  if (pathname === "/admin/login") {
    return <>{children}</>;
  }

  if (loading || !authorized) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-slate-500 animate-pulse">
          Authenticating access...
        </p>
      </div>
    );
  }

  const submitSearch = () => {
    const query = searchQuery.trim();
    if (!query) return;
    router.push(`/admin/customers?search=${encodeURIComponent(query)}`);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950 dark:bg-slate-950 dark:text-slate-50">
      <Sidebar open={open} onClose={() => setOpen(false)} />

      {open ? (
        <button
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setOpen(false)}
        />
      ) : null}

      <div className={cn("relative transition-all duration-300", open ? "lg:pl-64" : "lg:pl-0")}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 sm:px-6">
          <Button variant="ghost" size="icon" onClick={() => setOpen(!open)} aria-label="Toggle sidebar">
            <Menu className="h-5 w-5" />
          </Button>

          <div className="relative ml-auto hidden flex-1 justify-center md:flex">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSearch();
              }}
              className="max-w-lg pl-9"
              placeholder="Search customers, invoices, or tickets..."
            />
          </div>

          <div className="relative ml-auto flex items-center gap-2">
            <div className="relative">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Notifications"
                onClick={() => setNotifOpen(!notifOpen)}
                className="relative"
              >
                <Bell className="h-4 w-4" />
                {totalAlerts > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                    {totalAlerts > 99 ? "99+" : totalAlerts}
                  </span>
                )}
              </Button>

              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                  <div className="absolute right-0 top-12 z-40 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl animate-in fade-in zoom-in-95 duration-150 dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center justify-between border-b border-slate-100 px-2 pb-2.5 dark:border-slate-900">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        System Notifications
                      </p>
                      {totalAlerts > 0 ? (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          {totalAlerts} action{totalAlerts !== 1 ? "s" : ""}
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          All clear
                        </span>
                      )}
                    </div>
                    <div className="mt-2 space-y-1.5 text-xs">
                      {notifCounts.newPayments > 0 && (
                        <a
                          href="/admin/payments"
                          onClick={() => setNotifOpen(false)}
                          className="flex items-center justify-between rounded-xl p-2 transition hover:bg-slate-50 dark:hover:bg-slate-900"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300">New Payments Awaiting Review</span>
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-700">
                            {notifCounts.newPayments} new
                          </span>
                        </a>
                      )}
                      {notifCounts.overdueCustomers > 0 && (
                        <a
                          href="/admin/customers"
                          onClick={() => setNotifOpen(false)}
                          className="flex items-center justify-between rounded-xl p-2 transition hover:bg-slate-50 dark:hover:bg-slate-900"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300">Overdue Customers</span>
                          <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">
                            {notifCounts.overdueCustomers} overdue
                          </span>
                        </a>
                      )}
                      {notifCounts.deadlineCount > 0 && (
                        <a
                          href="/admin/billing"
                          onClick={() => setNotifOpen(false)}
                          className="flex items-center justify-between rounded-xl p-2 transition hover:bg-slate-50 dark:hover:bg-slate-900"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300">Due Within 3 Days</span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-700">
                            {notifCounts.deadlineCount} due soon
                          </span>
                        </a>
                      )}
                      {notifCounts.pendingReminders > 0 && (
                        <a
                          href="/admin/billing"
                          onClick={() => setNotifOpen(false)}
                          className="flex items-center justify-between rounded-xl p-2 transition hover:bg-slate-50 dark:hover:bg-slate-900"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300">Unpaid Billing Statements</span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-700">
                            {notifCounts.pendingReminders} pending
                          </span>
                        </a>
                      )}
                      {totalAlerts === 0 && (
                        <div className="py-4 text-center text-slate-400">
                          No pending notifications or overdue accounts.
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <ThemeToggle />
            <button className="flex items-center gap-2 rounded-2xl px-1 py-1 text-left">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-sky-400 text-[11px] font-bold text-white shadow-sm">
                JC
              </span>
              <span className="hidden sm:block">
                <span className="block text-xs font-semibold leading-tight">Jay-ar Cope</span>
                <span className="block text-[10px] leading-tight text-slate-500 dark:text-slate-400">Administrator</span>
              </span>
            </button>
          </div>
        </header>

        <main className="relative mx-auto flex w-full max-w-[1680px] flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
