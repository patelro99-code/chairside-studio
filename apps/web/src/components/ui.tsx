import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/** Shared primitives: keep every screen to one primary action and quiet secondary ones. */

type Variant = "primary" | "secondary" | "quiet" | "accent";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ink text-white shadow-sm hover:bg-black",
  accent: "bg-accent text-white shadow-sm shadow-indigo-900/10 hover:brightness-110",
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

/** The smile-arc mark: one confident curve, the shape every cosmetic case is planned around. */
export function ArcMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <rect width="32" height="32" rx="10" fill="var(--color-ink)" />
      <path d="M7 13.5c5.6 7.6 12.4 7.6 18 0" fill="none" stroke="var(--color-gum)" strokeWidth="3.2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ href = "/", subtitle }: { href?: string; subtitle?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2.5">
      <ArcMark />
      <span className="leading-tight">
        <span className={subtitle ? "block text-[15px] font-semibold tracking-tight" : "font-display block text-[22px] font-semibold"}>{subtitle ?? "Arc"}</span>
        {subtitle && <span className="block text-[11px] text-stone-500">Arc</span>}
      </span>
    </Link>
  );
}
