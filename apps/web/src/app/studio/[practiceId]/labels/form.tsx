"use client";

import { useMemo, useState, useTransition } from "react";
import { composeLabels, type LabelSettings } from "@chairside/content";
import { saveLabels } from "./actions";

const SWITCHES: Array<{ key: Exclude<keyof LabelSettings, "custom">; title: string; hint: string }> = [
  { key: "practiceDetails", title: "Practice details", hint: "Your practice name, plus registration numbers of clinicians named on a design (and NHS/private status in the UK)." },
  { key: "resultsVary", title: "“Individual results vary.”", hint: "On designs with patient photos or before/after." },
  { key: "consentNote", title: "“Shared with the patient's consent.”", hint: "On designs with patient photos." },
  { key: "priceNote", title: "“Prices from; final cost confirmed after assessment.”", hint: "When a design mentions a price." },
  { key: "illustrative", title: "“Images are illustrative.”", hint: "When a design uses library or AI images." },
  { key: "madeWithAi", title: "“Made with AI.”", hint: "On anything written, drawn, voiced or filmed by AI." },
];

const REGIONS: Array<[string, string]> = [
  ["global", "Worldwide (no regional suggestions)"],
  ["uk", "United Kingdom"],
  ["eu", "Europe / Portugal"],
  ["us", "United States"],
  ["br", "Brazil"],
  ["au", "Australia"],
];

export function LabelsForm({ practiceId, practiceName, initial, region }: { practiceId: string; practiceName: string; initial: LabelSettings; region: string }) {
  const [s, setS] = useState<LabelSettings>(initial);
  const [r, setR] = useState(region);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const preview = useMemo(
    () =>
      composeLabels(s, {
        practiceName,
        region: r,
        nhsStatus: "mixed",
        registrations: [{ name: "Dr A Example", registration: "123456" }],
        patientImage: true,
        beforeAfter: true,
        price: true,
        illustrative: true,
        aiMade: true,
      }),
    [s, r, practiceName],
  );

  return (
    <form
      className="mt-10 space-y-10"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await saveLabels(practiceId, s, r);
          setMsg({ ok: res.ok, text: res.message });
        });
      }}
    >
      <section>
        <h2 className="font-display text-2xl font-light">Labels on your designs and videos</h2>
        <p className="mt-2 text-sm text-slate">All optional. Turn on what you want; with everything off, nothing is added.</p>
        <div className="mt-5 divide-y divide-line border-y border-line">
          {SWITCHES.map((w) => (
            <label key={w.key} className="flex cursor-pointer items-start justify-between gap-6 py-4">
              <span>
                <span className="block font-medium text-ink">{w.title}</span>
                <span className="mt-0.5 block text-sm text-slate">{w.hint}</span>
              </span>
              <input type="checkbox" checked={s[w.key]} onChange={(e) => setS({ ...s, [w.key]: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-ink" />
            </label>
          ))}
        </div>
        <label className="mt-6 block text-sm font-medium text-ink">
          Your own line (optional)
          <input
            value={s.custom ?? ""}
            maxLength={160}
            onChange={(e) => setS({ ...s, custom: e.target.value || null })}
            placeholder="e.g. Fictional patient for illustration."
            className="mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-2.5 text-[15px] outline-none focus:border-ink/40"
          />
        </label>
      </section>

      <section>
        <h2 className="font-display text-2xl font-light">Preview</h2>
        <p className="mt-2 text-sm text-slate">On a design with every kind of content, the band would read:</p>
        <div className="mt-4 rounded-xl bg-ink px-5 py-4 text-center text-sm text-surface">{preview.length ? preview.join(" · ") : <span className="opacity-60">No band</span>}</div>
      </section>

      <section>
        <h2 className="font-display text-2xl font-light">Where you practise</h2>
        <p className="mt-2 text-sm text-slate">Arc shows local advertising tips as suggestions you can ignore. Nothing is ever blocked by them.</p>
        <select value={r} onChange={(e) => setR(e.target.value)} className="mt-4 h-11 rounded-full border border-line bg-white px-4 text-sm">
          {REGIONS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </section>

      <div className="flex flex-wrap items-center gap-4 border-t border-line pt-6">
        <button disabled={pending} className="h-11 rounded-full bg-ink px-6 text-sm font-semibold text-surface disabled:opacity-50">
          {pending ? "Saving…" : "Save"}
        </button>
        {msg && <p className={`text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
      </div>
    </form>
  );
}
