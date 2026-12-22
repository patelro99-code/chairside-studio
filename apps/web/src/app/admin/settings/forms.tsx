"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import type { ActionState } from "../practices/actions";
import { saveDeclaration, saveLimits, savePricing, saveRedPolicy } from "./actions";

const init: ActionState = { ok: false, message: null };
const field = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm";
const save = "rounded-full bg-ink px-5 py-2 text-sm font-medium text-surface disabled:opacity-50";

export function PricingForm(p: { price: number; trialMonths: number; pilotDays: number; showPrices: boolean }) {
  const [s, action, pending] = useActionState(savePricing, init);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm font-medium">Price per practice, per month (£)<input name="price" type="number" min={0} step="0.01" defaultValue={p.price / 100} className={field} /></label>
        <label className="text-sm font-medium">Free trial (months)<input name="trial_months" type="number" min={0} max={12} defaultValue={p.trialMonths} className={field} /></label>
        <label className="text-sm font-medium">Pilot length (days)<input name="pilot_days" type="number" min={1} max={180} defaultValue={p.pilotDays} className={field} /></label>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="show_prices" defaultChecked={p.showPrices} className="mt-0.5 h-5 w-5 accent-ink" />
        <span><span className="font-medium">Show prices to practices</span><span className="block text-slate">Off for now. A practice in its pilot never sees a price, even when this is on.</span></span>
      </label>
      <button disabled={pending} className={save}>Save</button>
      <ActionResult state={s} />
    </form>
  );
}

const KIND: Record<string, string> = { image_edit: "Photo edits", image_gen: "AI pictures", video_gen: "AI video clips", voiceover: "Voiceovers" };
const TIER: Record<string, string> = { trial: "Free month", pilot: "Pilot", studio: "Subscribed", studio_pro: "Studio Pro" };
const COST: Record<string, string> = { text: "Written draft", vision: "Photo check", image_edit: "Photo edit", image_gen: "AI picture", voiceover: "Voiceover", video_text_second: "Video from words, per second", video_photo_second: "Video from a photo, per second" };

export function LimitsForm(p: { allowances: Record<string, Record<string, number>>; ceilings: Record<string, number>; costs: Record<string, number> }) {
  const [s, action, pending] = useActionState(saveLimits, init);
  const cell = "h-9 w-20 rounded-lg border border-line bg-white px-2 text-right text-sm tabular-nums";
  return (
    <form action={action} className="space-y-6">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate">
              <th className="py-2 pr-4 font-medium">Each month</th>
              {Object.keys(TIER).map((t) => <th key={t} className="px-2 py-2 text-right font-medium">{TIER[t]}</th>)}
            </tr>
          </thead>
          <tbody>
            {Object.keys(KIND).map((k) => (
              <tr key={k} className="border-t border-line">
                <td className="py-2 pr-4">{KIND[k]}</td>
                {Object.keys(TIER).map((t) => <td key={t} className="px-2 py-2 text-right"><input aria-label={`${KIND[k]}, ${TIER[t]}`} name={`allow.${t}.${k}`} type="number" min={0} defaultValue={p.allowances[t]?.[k] ?? 0} className={cell} /></td>)}
              </tr>
            ))}
            <tr className="border-t border-line font-medium">
              <td className="py-2 pr-4">AI cost ceiling (£)</td>
              {Object.keys(TIER).map((t) => <td key={t} className="px-2 py-2 text-right"><input aria-label={`AI cost ceiling, ${TIER[t]}`} name={`ceiling.${t}`} type="number" min={0} step="0.01" defaultValue={(p.ceilings[t] ?? 0) / 100} className={cell} /></td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <div>
        <p className="text-sm font-medium">Estimated cost to Arc of one use (pence)</p>
        <p className="text-sm text-slate">Used to count towards the ceiling. Only the two video figures come from a published price list; check the others against your first real bills.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {Object.keys(COST).map((k) => <label key={k} className="flex items-center justify-between gap-3 text-sm">{COST[k]}<input name={`cost.${k}`} type="number" min={0} step="0.1" defaultValue={p.costs[k] ?? 0} className={cell} /></label>)}
        </div>
      </div>
      <button disabled={pending} className={save}>Save</button>
      <ActionResult state={s} />
    </form>
  );
}

export function DeclarationForm(p: { label: string; body: string; version: number; draft: boolean }) {
  const [s, action, pending] = useActionState(saveDeclaration, init);
  return (
    <form action={action} className="space-y-4">
      <p className={`rounded-lg px-3 py-2 text-sm ${p.draft ? "bg-warn-soft text-ink" : "bg-ok-soft text-ink"}`}>Version {p.version}. {p.draft ? "Draft: not yet approved by a solicitor. People see this when they sign." : "Marked as approved by a solicitor."}</p>
      <label className="block text-sm font-medium">Button<input name="label" defaultValue={p.label} maxLength={60} className={field} /></label>
      <label className="block text-sm font-medium">Wording (write [practice] where the practice&apos;s name goes)<textarea name="body" defaultValue={p.body} rows={6} maxLength={2000} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm leading-relaxed" /></label>
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" name="solicitor" defaultChecked={!p.draft} className="h-5 w-5 accent-ink" />A solicitor has approved this exact wording</label>
      <button disabled={pending} className={save}>Save as a new version</button>
      <ActionResult state={s} />
    </form>
  );
}

export function RedPolicyRow({ region, label, policy }: { region: string; label: string; policy: string }) {
  const [s, action, pending] = useActionState(saveRedPolicy, init);
  return (
    <form action={action} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 text-sm">
      <input type="hidden" name="region" value={region} />
      <span className="font-medium">{label}</span>
      <span className="flex items-center gap-4">
        {[["block", "Block"], ["export", "Download only, once signed"]].map(([v, l]) => (
          <label key={v} className="flex items-center gap-1.5"><input type="radio" name="policy" value={v} defaultChecked={policy === v} className="accent-ink" />{l}</label>
        ))}
        <label className="flex items-center gap-1.5 text-slate/60"><input type="radio" disabled />Publish (locked)</label>
        <button disabled={pending} className="rounded-full px-3 py-1 text-xs font-medium ring-1 ring-ink/20">Save</button>
      </span>
      {s.message && <span className={`w-full text-right text-xs ${s.ok ? "text-ok" : "text-bad"}`}>{s.message}</span>}
    </form>
  );
}
