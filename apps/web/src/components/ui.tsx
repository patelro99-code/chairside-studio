import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/**
 * Shared primitives in the drpatel.dentist idiom: navy, gold and outlined pills; hairline cards;
 * one primary action per screen, quiet secondary ones.
 */

type Variant = "primary" | "secondary" | "quiet" | "accent";
const VARIANT: Record<Variant, string> = {
  primary: "bg-ink text-surface hover:bg-ink/90",
  accent: "bg-accent text-ink hover:brightness-105",
  secondary: "bg-surface text-ink ring-1 ring-ink/15 hover:ring-ink/35",
  quiet: "text-slate hover:bg-parchment hover:text-ink",
};
const SIZE = { sm: "h-8 px-3.5 text-xs", md: "h-10 px-5 text-sm", lg: "h-12 px-7 text-[15px]" };

export function buttonClass(variant: Variant = "primary", size: keyof typeof SIZE = "md", extra = "") {
  return `inline-flex items-center justify-center gap-2 rounded-full font-semibold tracking-[-0.005em] transition disabled:opacity-45 ${VARIANT[variant]} ${SIZE[size]} ${extra}`;
}

export function Button({ variant = "primary", size = "md", className = "", ...p }: ComponentProps<"button"> & { variant?: Variant; size?: keyof typeof SIZE }) {
  return <button {...p} className={buttonClass(variant, size, className)} />;
}

export function LinkButton({ variant = "primary", size = "md", className = "", ...p }: ComponentProps<typeof Link> & { variant?: Variant; size?: keyof typeof SIZE }) {
  return <Link {...p} className={buttonClass(variant, size, className)} />;
}

export function Card({ className = "", ...p }: ComponentProps<"div">) {
  return <div {...p} className={`rounded-2xl border border-line bg-enamel ${className}`} />;
}

export function PageHeader({ title, subtitle, action, label }: { title: string; subtitle?: ReactNode; action?: ReactNode; label?: string }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
      <div>
        {label && <p className="label mb-3">{label}</p>}
        <h1 className="font-display text-[2.6rem] font-light leading-[1.05]">{title}</h1>
        {subtitle && <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-slate">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export type Tone = "neutral" | "good" | "warn" | "bad" | "pro";
const TONE: Record<Tone, string> = {
  neutral: "bg-parchment text-slate",
  good: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  pro: "bg-ink text-accent",
};

/** Understated status pill: a small dot plus words, never colour alone. */
export function Badge({ tone = "neutral", children, dot = true }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[11px] font-semibold tracking-[0.01em] ${TONE[tone]}`}>
      {dot && tone !== "pro" && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />}
      {children}
    </span>
  );
}

/** The smile-arc mark, in navy and gold. */
export function ArcMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden className={className}>
      <circle cx="16" cy="16" r="15.25" fill="none" stroke="var(--color-accent)" strokeWidth="1" />
      <path d="M8.5 13.5c4.6 6.8 10.4 6.8 15 0" fill="none" stroke="var(--color-ink)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Wordmark, set like drpatel.dentist: serif name over a small gold descriptor. */
export function Logo({ href = "/", subtitle }: { href?: string; subtitle?: string }) {
  return (
    <Link href={href} className="flex min-w-0 items-center gap-3">
      <ArcMark className="h-8 w-8 shrink-0" />
      <span className="min-w-0 leading-none">
        <span className="font-display block break-words text-[22px] font-normal leading-none">{subtitle ?? "Arc"}</span>
        <span className="mt-1.5 block text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-deep">{subtitle ? "Arc studio" : "Clinical marketing studio"}</span>
      </span>
    </Link>
  );
}
