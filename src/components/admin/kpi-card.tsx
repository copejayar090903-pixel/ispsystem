import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, type LucideIcon } from "lucide-react";
import { cn } from "@/src/lib/utils";

export type KpiTone = "blue" | "violet" | "emerald" | "amber" | "rose" | "slate";

const tones: Record<KpiTone, string> = {
  blue: "bg-blue-50 text-blue-600",
  violet: "bg-violet-50 text-violet-600",
  emerald: "bg-emerald-50 text-emerald-600",
  amber: "bg-orange-50 text-orange-500",
  rose: "bg-rose-50 text-rose-600",
  slate: "bg-slate-100 text-slate-600",
};

const sparkColors: Record<KpiTone, string> = {
  blue: "#2563eb",
  violet: "#7c3aed",
  emerald: "#10b981",
  amber: "#f97316",
  rose: "#e11d48",
  slate: "#64748b",
};

function Sparkline({ data, color }: { data: number[]; color: string }) {
  if (data.length < 2) return null;
  const width = 78;
  const height = 34;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const points = data.map((value, index) => {
    const x = (index / (data.length - 1)) * width;
    const y = height - 4 - ((value - min) / span) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = points.join(" ");
  const area = `${line} ${width},${height} 0,${height}`;
  const gradientId = `spark-${color.replace("#", "")}`;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-8 w-20 shrink-0 self-end"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gradientId})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function KpiCard({
  label,
  value,
  detail,
  change,
  changeLabel = "from last month",
  icon: Icon,
  tone = "blue",
  href,
  sparkline,
}: {
  label: string;
  value: string | number;
  detail?: string;
  change?: number | null;
  changeLabel?: string;
  icon: LucideIcon;
  tone?: KpiTone;
  href?: string;
  sparkline?: number[];
}) {
  const hasChange = typeof change === "number" && Number.isFinite(change);
  const positive = hasChange ? (change as number) >= 0 : true;

  const inner = (
    <div className="group flex h-full flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm shadow-slate-200/50 transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
            tones[tone],
          )}
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold text-slate-500">{label}</p>
          <p className="mt-1 truncate text-[21px] font-bold leading-tight tabular-nums text-slate-950">
            {typeof value === "number" ? value.toLocaleString("en-PH") : value}
          </p>
        </div>
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="min-w-0 flex-1 text-[11px] leading-snug">
          {hasChange ? (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-semibold",
                positive ? "text-emerald-600" : "text-rose-600",
              )}
            >
              {positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
              {Math.abs(change as number)}%
            </span>
          ) : null}
          <span className="ml-1 text-slate-500">{detail ?? (hasChange ? changeLabel : "")}</span>
        </div>
        {sparkline && sparkline.length > 1 ? (
          <Sparkline data={sparkline} color={sparkColors[tone]} />
        ) : null}
      </div>
    </div>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {inner}
      </Link>
    );
  }
  return inner;
}
