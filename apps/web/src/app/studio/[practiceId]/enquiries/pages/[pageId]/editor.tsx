"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { LandingContent } from "@chairside/content";
import { saveTreatmentPage, setTreatmentPageStatus } from "../../actions";

type Finding = { severity: string; message: string; fix?: string };
const input = "mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-2.5 text-[15px] outline-none focus:border-ink/40 disabled:bg-parchment";
const area = `${input} min-h-[6rem] leading-relaxed`;

export function PageEditor(p: { practiceId: string; pageId: string; status: "draft" | "approved"; initial: LandingContent; findings: Finding[]; canApprove: boolean }) {
  const router = useRouter();
  const [c, setC] = useState<LandingContent>(p.initial);
  const [findings, setFindings] = useState<Finding[]>(p.findings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const locked = p.status === "approved";
  const edit = (next: LandingContent) => {
    setC(next);
    setDirty(true);
  };

  const save = () =>
    start(async () => {
      const r = await saveTreatmentPage(p.practiceId, p.pageId, c);
      setMsg({ ok: r.ok, text: r.message });
      if (r.findings) setFindings(r.findings.filter((f) => f.severity === "block"));
      if (r.ok) setDirty(false);
      router.refresh();
    });
  const status = (s: "approved" | "draft" | "archived") =>
    start(async () => {
      const r = await setTreatmentPageStatus(p.practiceId, p.pageId, s);
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
      if (r.ok && s === "archived") router.push(`/studio/${p.practiceId}/enquiries`);
    });

  return (
    <div className="mt-10">
      {findings.length > 0 && !locked && (
        <div className="mb-8 rounded-xl border border-bad/25 bg-bad-soft px-5 py-4 text-sm text-bad" role="status">
          <p className="font-medium">Needs changes before approval</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {findings.map((f) => (
              <li key={f.message}>
                {f.message}
                {f.fix ? ` ${f.fix}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset disabled={locked || pending} className="space-y-6">
        <label className="block text-sm font-medium">
          Headline
          <input className={input} value={c.headline} maxLength={120} onChange={(e) => edit({ ...c, headline: e.target.value })} />
        </label>
        <label className="block text-sm font-medium">
          Introduction
          <textarea className={area} value={c.intro} maxLength={1200} onChange={(e) => edit({ ...c, intro: e.target.value })} />
        </label>
        {c.sections.map((s, i) => (
          <div key={i} className="rounded-2xl border border-line p-5">
            <label className="block text-sm font-medium">
              Section heading
              <input className={input} value={s.heading} maxLength={120} onChange={(e) => edit({ ...c, sections: c.sections.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)) })} />
            </label>
            <label className="mt-3 block text-sm font-medium">
              Text
              <textarea className={area} value={s.body} maxLength={2000} onChange={(e) => edit({ ...c, sections: c.sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)) })} />
            </label>
          </div>
        ))}
        <h2 className="pt-4 font-display text-2xl font-light">Common questions</h2>
        {c.faqs.map((f, i) => (
          <div key={i} className="rounded-2xl border border-line p-5">
            <label className="block text-sm font-medium">
              Question
              <input className={input} value={f.q} maxLength={200} onChange={(e) => edit({ ...c, faqs: c.faqs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)) })} />
            </label>
            <label className="mt-3 block text-sm font-medium">
              Answer
              <textarea className={area} value={f.a} maxLength={1200} onChange={(e) => edit({ ...c, faqs: c.faqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)) })} />
            </label>
            {!locked && (
              <button type="button" onClick={() => edit({ ...c, faqs: c.faqs.filter((_, j) => j !== i) })} className="mt-2 text-sm text-slate underline underline-offset-4">
                Remove question
              </button>
            )}
          </div>
        ))}
        {!locked && c.faqs.length < 10 && (
          <button type="button" onClick={() => edit({ ...c, faqs: [...c.faqs, { q: "", a: "" }] })} className="text-sm font-medium text-gold-deep underline underline-offset-4">
            Add a question
          </button>
        )}
      </fieldset>

      <div className="sticky bottom-0 mt-10 flex flex-wrap items-center gap-3 border-t border-line bg-surface/95 py-4 backdrop-blur">
        {!locked && (
          <button type="button" disabled={pending || !dirty} onClick={save} className="h-11 rounded-full px-5 text-sm font-medium ring-1 ring-ink/20 hover:ring-ink/40 disabled:opacity-40">
            Save draft
          </button>
        )}
        {!locked && p.canApprove && (
          <button
            type="button"
            disabled={pending || dirty || findings.length > 0}
            onClick={() => status("approved")}
            className="h-11 rounded-full bg-ink px-6 text-sm font-semibold text-surface hover:bg-ink/90 disabled:opacity-40"
            title={dirty ? "Save your changes first" : undefined}
          >
            Approve and publish
          </button>
        )}
        {!locked && !p.canApprove && <span className="text-sm text-slate">A clinician or the owner approves this page.</span>}
        {locked && (
          <button type="button" disabled={pending} onClick={() => status("draft")} className="h-11 rounded-full px-5 text-sm font-medium ring-1 ring-ink/20 hover:ring-ink/40 disabled:opacity-40">
            Return to draft to edit
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => status("archived")} className="h-11 rounded-full px-4 text-sm text-slate hover:text-bad disabled:opacity-40">
          Archive
        </button>
        {msg && <p className={`w-full text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
      </div>
    </div>
  );
}
