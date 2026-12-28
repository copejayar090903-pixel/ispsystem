"use client";

import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";

const FiberMapClient = dynamic(
  () => import("@/src/components/admin/fiber-map-client").then((m) => m.FiberMapClient),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[620px] items-center justify-center rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    ),
  },
);

export default function FiberMapPage() {
  return <FiberMapClient />;
}
