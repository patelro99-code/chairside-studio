import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/** Shared primitives: keep every screen to one primary action and quiet secondary ones. */

type Variant = "primary" | "secondary" | "quiet" | "accent";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ink text-white shadow-sm hover:bg-stone-800",
  accent: "bg-gradient-to-r from-teal-500 to-sky-600 text-white shadow-md shadow-sky-600/20 hover:brightness-110",
  secondary: "bg-white text-ink ring-1 ring-line hover:ring-stone-300",
  quiet: "text-stone-600 hover:bg-stone-100 hover:text-ink",
};
const SIZE = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm", lg: "h-12 px-6 text-base" };

export function buttonClass(variant: Variant = "primary", size: keyof typeof SIZE = "md", extra = "") {
  return `inline-flex items-center justify-center gap-2 rounded-full font-medium transition disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]} ${extra}`;
}

export function Button({ variant = "primary", size = "md", className = "", ...p }: ComponentProps<"button"> & { variant?: Variant; size?: keyof typeof SIZE }) {
  return <button {...p} className={buttonClass(variant, size, className)} />;
}

export function LinkButton({ variant = "primary", size = "md", className = "", ...p }: ComponentProps<typeof Link> & { variant?: Variant; size?: keyof typeof SIZE }) {
  return <Link {...p} className={buttonClass(variant, size, className)} />;
}

export function Card({ className = "", ...p }: ComponentProps<"div">) {
  return <div {...p} className={`rounded-3xl bg-white ring-1 ring-line shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`} />;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-stone-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "good" | "warn" | "pro"; children: ReactNode }) {
  const t = {
    neutral: "bg-stone-100 text-stone-700",
    good: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100",
    warn: "bg-amber-50 text-amber-800 ring-1 ring-amber-100",
    pro: "bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white",
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${t}`}>{children}</span>;
}

export function Logo({ href = "/", subtitle }: { href?: string; subtitle?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2.5">
      <span aria-hidden className="grid h-8 w-8 place-items-center rounded-[10px] bg-ink text-[15px] text-white">
        ✦
      </span>
      <span className="leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight">{subtitle ?? "Chairside Studio"}</span>
        {subtitle && <span className="block text-[11px] text-stone-500">Chairside Studio</span>}
      </span>
    </Link>
  );
}
