"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { NoticeView, Subject } from "@/lib/notices";
import { useUnsavedEdits } from "@/app/app/[practiceId]/content/unsaved-edits";
import { signNoticeAction, switchWordingAction, withdrawNoticeAction } from "./actions";

const TONE = {
  green: { box: "border-ok/25 bg-ok-soft", dot: "bg-ok", title: "Green: no notices" },
  amber: { box: "border-warn/30 bg-warn-soft", dot: "bg-warn", title: "Amber notice" },
  red: { box: "border-bad/30 bg-bad-soft", dot: "bg-bad", title: "Red notice" },
} as const;
const WHY: Record<string, string> = { patient_case: "it shows a patient case", clinical_claim: "it makes a clinical claim", offer: "it mentions a price or an offer", edited_outside: "it was finished outside Arc" };
const btn = "h-9 rounded-full px-4 text-[13px] font-medium disabled:opacity-40";

/** One notice, its source, and the choices: edit, switch wording, or sign. */
export function NoticePanel({ practiceId, subject, view, isOwner, editHref }: { practiceId: string; subject: Subject; view: NoticeView; isOwner: boolean; editHref: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "switch" | "sign">("idle");
  const [changes, setChanges] = useState<Array<{ from: string; to: string }>>([]);
  const [left, setLeft] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const unsaved = useUnsavedEdits();
  const t = TONE[view.passed ? view.rating : "red"];
  const shown = view.findings.filter((f) => f.rating !== "green");
  const tips = view.findings.filter((f) => f.rating === "green");

  const preview = () =>
    start(async () => {
      const r = await switchWordingAction(practiceId, subject, false);
      setMsg(r.ok ? null : { ok: false, text: r.message });
      setChanges(r.changes ?? []);
      setLeft(r.left ?? []);
      setMode(r.ok ? "switch" : "idle");
    });
  const apply = () =>
    start(async () => {
      const r = await switchWordingAction(practiceId, subject, true);
      setMsg({ ok: r.ok, text: r.message });
      setMode("idle");
      router.refresh();
    });
  const sign = () =>
    start(async () => {
      const r = await signNoticeAction(practiceId, subject, { fingerprint: view.fingerprint, declarationId: view.declaration.id, name, password, agreed });
      setPassword("");
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) setMode("idle");
      router.refresh();
    });
  const withdraw = () =>
    start(async () => {
      const r = await withdrawNoticeAction(practiceId, view.signed!.id, null);
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
    });

  return (
    <section id="notice" className={`scroll-mt-24 rounded-2xl border p-5 text-sm text-ink ${t.box}`} aria-label="Legal notice">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${t.dot}`} />
        {view.passed ? t.title : "This can't be used as it is"}
      </h2>
      {view.passed && view.rating === "green" && <p className="mt-1">This checks advertising wording only. Please check the clinical facts.</p>}
      {!view.passed && view.findings.some((f) => f.severity === "block" && f.protected !== false) && <p className="mt-1">It breaks a patient-protection rule. These rules can&apos;t be signed away.</p>}
      {view.passed && view.rating === "amber" && <p className="mt-1">Edit it, switch to the compliant wording, or the practice owner signs and takes responsibility.</p>}
      {view.passed && view.rating !== "green" && shown.length === 0 && <p className="mt-1">Arc couldn&apos;t load the reason. Refresh the page to check it again.</p>}
      {view.passed && view.rating === "red" && <p className="mt-1">Edit it or switch to the compliant wording. If the owner signs, it can be downloaded, but Arc never posts it.</p>}
      {view.signoff.length > 0 && <p className="mt-1">The owner or a clinician approves this, because {view.signoff.map((s) => WHY[s] ?? s).join(" and ")}.</p>}

      {shown.length > 0 && (
        <ul className="mt-4 space-y-3">
          {shown.map((f, i) => (
            <li key={i} className="border-l-2 border-ink/20 pl-3">
              <span className="font-medium">{f.protected ? "Must change" : f.rating === "red" ? "Red" : "Amber"}:</span> {f.message}
              {f.excerpt && <span className="mt-0.5 block text-xs italic text-slate">{f.excerpt}</span>}
              {f.fix && <span className="mt-0.5 block text-xs text-slate">What to do: {f.fix}</span>}
              {f.source ? (
                <span className="mt-0.5 block text-xs text-slate">
                  Source:{" "}
                  <a href={f.source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    {f.source.label}
                  </a>
                  , read {new Date(f.source.checkedOn).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                  {f.stale ? ". This rule may be out of date." : ""}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {tips.length > 0 && <p className="mt-3 text-xs text-slate">{tips.map((f) => f.message).join(" ")}</p>}

      {view.signed && view.rating !== "green" && (
        <p className="mt-4 rounded-xl bg-enamel px-3 py-2">
          Signed by {view.signed.name} on {new Date(view.signed.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}.
          {isOwner && (
            <button type="button" disabled={pending} onClick={withdraw} className="ml-2 font-medium text-bad underline underline-offset-2">
              Withdraw
            </button>
          )}
        </p>
      )}

      {shown.length > 0 && !view.signed && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a href={editHref} className={`${btn} inline-flex items-center bg-enamel ring-1 ring-ink/15`}>
            Edit
          </a>
          <button type="button" disabled={pending} onClick={preview} className={`${btn} bg-ink text-surface`}>
            Switch wording
          </button>
          {view.passed && !view.locked && isOwner && (
            <button type="button" disabled={pending} onClick={() => setMode(mode === "sign" ? "idle" : "sign")} className={`${btn} ring-1 ring-ink/25`}>
              {view.declaration.label}
            </button>
          )}
          {view.passed && !view.locked && !isOwner && <span className="text-xs text-slate">Only the practice owner can sign.</span>}
          {view.passed && view.locked && <span className="text-xs text-slate">Signing is off: {view.locked}</span>}
        </div>
      )}

      {mode === "switch" && (
        <div className="mt-4 rounded-xl bg-enamel p-4">
          <p className="font-medium">The compliant version changes this:</p>
          <ul className="mt-2 space-y-3">
            {changes.map((c, i) => (
              <li key={i} className="grid gap-1 sm:grid-cols-2 sm:gap-4">
                <span className="whitespace-pre-line text-slate line-through decoration-bad/50">{c.from}</span>
                <span className="whitespace-pre-line">{c.to || "(removed)"}</span>
              </li>
            ))}
          </ul>
          {left.length > 0 && <p className="mt-3 text-xs text-slate">Still to deal with afterwards: {left.join(" ")}</p>}
          <button type="button" disabled={pending} onClick={apply} className={`${btn} mt-3 bg-ink text-surface`}>
            {pending ? "Switching…" : "Use this wording"}
          </button>
        </div>
      )}

      {mode === "sign" && (
        <form
          className="mt-4 space-y-3 rounded-xl bg-enamel p-4"
          onSubmit={(e) => {
            e.preventDefault();
            sign();
          }}
        >
          {view.declaration.draft && <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs">Draft wording, not yet approved by a solicitor.</p>}
          <label className="flex gap-3">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-ink" />
            <span>{view.declaration.body}</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium">
              Your full name
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} className="mt-1 h-10 w-full px-3 text-sm" />
            </label>
            <label className="block text-xs font-medium">
              Your Arc password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="mt-1 h-10 w-full px-3 text-sm" />
            </label>
          </div>
          <p className="text-xs text-slate">Arc records your name, the time, this exact draft, the notice, its source and this wording. If the draft changes, it needs signing again.</p>
          <button disabled={pending || unsaved || !agreed || name.trim().length < 3 || !password} className={`${btn} bg-ink text-surface`}>
            {pending ? "Signing…" : view.declaration.label}
          </button>
          {unsaved && <p className="text-xs text-slate">You have changes that aren&apos;t saved. Save them first, then sign.</p>}
        </form>
      )}
      {msg && <p className={`mt-3 ${msg.ok ? "text-ok" : "text-bad"}`} role="status">{msg.text}</p>}
    </section>
  );
}
