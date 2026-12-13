"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveKitAction, confirmPhotos, requestEdit, setKitThemeAction, withdrawCaseConsent } from "./actions";
import { AssetCard, type CardItem } from "./asset-card";
import type { EditorConfig } from "./editor-sheet";

export type Badge = "passed" | "needs_revision" | "needs_signoff";

export interface KitTabView {
  format: string;
  label: string;
  badge: Badge;
  items: Array<CardItem & { findings: Array<{ severity: string; message: string; fix?: string }>; badge: Badge }>;
}

export interface KitView {
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  isClinical: boolean;
  createdLabel: string;
  tabs: KitTabView[];
  counts: Record<Badge, number>;
  approvedCount: number;
  total: number;
  primary: { action: "approve" | "fix" | "download" | "wait" | "none"; label: string };
  canDownload: boolean;
  packHref: string;
  disclosures: string[];
  cover: { heading: string; body: string } | null;
  risk: { heading: string; body: string } | null;
  openRequests: Array<{ note: string; status: string; response: string | null }>;
  /** Campaign colour override (null = Brand Kit). */
  themeAccent: string | null;
  brandPrimary: string;
  /** Patient case behind a clinical campaign (for withdrawal). */
  caseId: string | null;
  /** Set when consent was withdrawn or expired: nothing more leaves Chairside. */
  consentBlocked: string | null;
}

const BADGE: Record<Badge, { label: string; cls: string }> = {
  passed: { label: "Passed", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  needs_revision: { label: "Needs revision", cls: "bg-rose-50 text-rose-800 ring-rose-200" },
  needs_signoff: { label: "Needs clinician sign-off", cls: "bg-amber-50 text-amber-900 ring-amber-200" },
};

export function BadgePill({ badge }: { badge: Badge }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${BADGE[badge].cls}`}>{BADGE[badge].label}</span>;
}

export function KitCard({ practiceId, kit, canApproveClinical, canCreate, editors }: { practiceId: string; kit: KitView; canApproveClinical: boolean; canCreate: boolean; editors: EditorConfig }) {
  const router = useRouter();
  const [tab, setTab] = useState(0);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [colour, setColour] = useState(kit.themeAccent ?? kit.brandPrimary);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const [live, setLive] = useState<Array<{ id: string; platforms: string[] | null; post_urls: Record<string, string> | null }>>([]);
  const blocked = Boolean(kit.consentBlocked);
  const active = kit.tabs[Math.min(tab, kit.tabs.length - 1)];

  const approve = () =>
    start(async () => {
      const r = await approveKitAction(practiceId, kit.id);
      setPhotos(r.photosToConfirm?.length ? r.photosToConfirm : null);
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
    });

  const confirmAndApprove = () =>
    start(async () => {
      if (photos) await confirmPhotos(practiceId, photos);
      setPhotos(null);
      const r = await approveKitAction(practiceId, kit.id);
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
    });

  const applyColour = (accent: string | null) =>
    start(async () => {
      const r = await setKitThemeAction(practiceId, kit.id, accent);
      setMsg({ ok: r.ok, text: r.message });
      router.refresh();
    });

  const withdraw = () =>
    start(async () => {
      const r = await withdrawCaseConsent(practiceId, kit.caseId!, reason || null);
      setMsg({ ok: r.ok, text: r.message });
      setLive(r.published);
      if (r.ok) setWithdrawing(false);
      router.refresh();
    });

  const sendRequest = () =>
    start(async () => {
      const r = await requestEdit(practiceId, { kitId: kit.id, itemId: null, note: active ? `[${active.label}] ${note}` : note });
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) {
        setNote("");
        setAsking(false);
      }
      router.refresh();
    });

  return (
    <article className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-line" data-kit={kit.id}>
      <header className="flex flex-wrap items-start justify-between gap-4 px-7 pt-7">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
            {kit.isClinical ? "Patient case" : "Campaign"} · {kit.createdLabel}
          </p>
          <h3 className="mt-1 font-display text-2xl leading-tight text-ink">{kit.title}</h3>
          <p className="mt-1 text-sm text-stone-600">
            {kit.statusLabel}
            {kit.total ? ` · ${kit.approvedCount}/${kit.total} approved` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(kit.counts) as Badge[])
            .filter((b) => kit.counts[b])
            .map((b) => (
              <span key={b} className={`rounded-full px-2.5 py-1 text-xs ring-1 ${BADGE[b].cls}`}>
                {kit.counts[b]} {BADGE[b].label.toLowerCase()}
              </span>
            ))}
        </div>
      </header>

      {blocked && (
        <div className="mx-7 mt-5 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-900" role="status">
          <strong>Blocked:</strong> {kit.consentBlocked}. Nothing from this campaign can be scheduled, downloaded or sent to an editor. Anything already posted
          should be taken down.
        </div>
      )}

      {(kit.cover || kit.risk || kit.disclosures.length > 0) && (
        <div className="mx-7 mt-5 grid gap-3 rounded-2xl bg-stone-50 p-4 text-sm sm:grid-cols-2">
          {kit.cover && (
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-stone-500">Cover</p>
              <p className="font-medium text-ink">{kit.cover.heading}</p>
              <p className="text-stone-600">{kit.cover.body}</p>
            </div>
          )}
          {kit.risk && (
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-stone-500">Risks &amp; alternatives</p>
              <p className="font-medium text-ink">{kit.risk.heading}</p>
              <p className="line-clamp-3 text-stone-600">{kit.risk.body}</p>
            </div>
          )}
          {kit.disclosures.length > 0 && (
            <p className="text-xs text-stone-500 sm:col-span-2">On every design: {kit.disclosures.join(" · ")}</p>
          )}
        </div>
      )}

      <nav className={`mt-5 flex gap-1${blocked ? " hidden" : ""} overflow-x-auto border-b border-line px-5`} role="tablist" aria-label="Formats">
        {kit.tabs.map((t, i) => (
          <button
            key={t.format}
            role="tab"
            aria-selected={i === tab}
            onClick={() => setTab(i)}
            className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm ${i === tab ? "border-ink font-medium text-ink" : "border-transparent text-stone-500 hover:text-ink"}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${t.badge === "passed" ? "bg-emerald-500" : t.badge === "needs_revision" ? "bg-rose-500" : "bg-amber-500"}`} aria-hidden />
            {t.label}
          </button>
        ))}
      </nav>

      {active && !blocked && (
        <div className="grid gap-6 px-7 py-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <div className="space-y-4">
            {active.items.map((it) => (
              <AssetCard key={it.id} practiceId={practiceId} item={it} canApprove={kit.isClinical ? canApproveClinical : canCreate} editors={editors} />
            ))}
          </div>
          <div className="space-y-4 text-sm">
            {active.items.map((it) => (
              <div key={it.id}>
                <div className="flex items-center gap-2">
                  <BadgePill badge={it.badge} />
                  {it.scheduledFor && <span className="text-xs text-stone-500">Scheduled {new Date(it.scheduledFor).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</span>}
                </div>
                {it.findings.length > 0 ? (
                  <ul className="mt-3 space-y-2">
                    {it.findings.map((f, i) => (
                      <li key={i} className={`rounded-xl px-3 py-2 ${f.severity === "block" ? "bg-rose-50 text-rose-900" : "bg-amber-50 text-amber-950"}`}>
                        {f.message}
                        {f.fix && <span className="mt-0.5 block text-xs opacity-80">Fix: {f.fix}</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-stone-600">No compliance issues found. {kit.isClinical ? "A clinician still signs off clinical content before anything posts." : ""}</p>
                )}
              </div>
            ))}
            <p className="text-xs text-stone-500">Edit the wording here (⋯ → Edit). Before/after photos are locked to the originals: crop and framing only.</p>
          </div>
        </div>
      )}

      <footer className="flex flex-wrap items-center gap-3 border-t border-line bg-stone-50/60 px-7 py-4">
        {!blocked && kit.primary.action === "approve" && (
          <button onClick={approve} disabled={pending} className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50">
            {pending ? "Approving…" : kit.primary.label}
          </button>
        )}
        {!blocked && (kit.primary.action === "wait" || kit.primary.action === "fix" || kit.primary.action === "none") && <span className="text-sm text-stone-600">{kit.primary.label}</span>}
        {!blocked && kit.canDownload && (
          <a href={kit.packHref} className={kit.primary.action === "download" ? "rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-800" : "rounded-full px-4 py-2 text-sm text-ink ring-1 ring-line hover:bg-white"}>
            Download pack (.zip)
          </a>
        )}
        {canCreate && (
          <button onClick={() => setAsking((a) => !a)} className="rounded-full px-4 py-2 text-sm text-stone-700 hover:bg-white hover:text-ink">
            Request an edit
          </button>
        )}
        {canCreate && kit.caseId && kit.isClinical && !blocked && (
          <button onClick={() => setWithdrawing((w) => !w)} className="rounded-full px-4 py-2 text-sm text-rose-700 hover:bg-rose-50">
            Withdraw consent
          </button>
        )}
        {canCreate && !blocked && !["approved", "scheduled"].includes(kit.status) && (
          <span className="ml-auto flex items-center gap-2 text-xs text-stone-600">
            <label className="flex items-center gap-1.5">
              Campaign colour
              <input type="color" value={colour} onChange={(e) => setColour(e.target.value.toUpperCase())} className="h-7 w-9 cursor-pointer rounded border border-line bg-white" aria-label="Campaign colour" />
            </label>
            <button onClick={() => applyColour(colour)} disabled={pending || colour === (kit.themeAccent ?? kit.brandPrimary)} className="rounded-full px-3 py-1 ring-1 ring-line hover:bg-white disabled:opacity-40">
              Apply
            </button>
            {kit.themeAccent && (
              <button onClick={() => applyColour(null)} disabled={pending} className="rounded-full px-3 py-1 hover:bg-white">
                Use Brand Kit
              </button>
            )}
          </span>
        )}
        {kit.openRequests.length > 0 && <span className="text-xs text-stone-500">{kit.openRequests.length} edit request{kit.openRequests.length === 1 ? "" : "s"} with our team</span>}
        {msg && <p className={`w-full text-sm ${msg.ok ? "text-emerald-800" : "text-rose-800"}`}>{msg.text}</p>}
        {photos && (
          <div className="w-full rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-950">
            Check the photos in this campaign show nothing that identifies the patient (no full face unless they consented, no names or charts).
            <button onClick={confirmAndApprove} disabled={pending} className="ml-3 rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">
              They&apos;re fine, approve
            </button>
          </div>
        )}
        {asking && (
          <div className="w-full">
            <label htmlFor={`req-${kit.id}`} className="text-xs text-stone-500">
              What should we change{active ? ` (${active.label})` : ""}? Our team picks this up and replies here.
            </label>
            <textarea id={`req-${kit.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={900} rows={2} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm" />
            <button onClick={sendRequest} disabled={pending || note.trim().length < 3} className="mt-2 rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">
              Send request
            </button>
          </div>
        )}
        {withdrawing && (
          <div className="w-full rounded-2xl bg-rose-50 p-4 text-sm text-rose-950">
            <p>
              This stops everything from this patient&apos;s case: queued posts are cancelled and nothing can be downloaded or scheduled. Posts that are already live
              are listed for you to take down.
            </p>
            <label htmlFor={`why-${kit.id}`} className="mt-2 block text-xs">
              Note (optional)
            </label>
            <input id={`why-${kit.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="mt-1 w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-sm" />
            <button onClick={withdraw} disabled={pending} className="mt-2 rounded-full bg-rose-700 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">
              {pending ? "Withdrawing…" : "Withdraw consent now"}
            </button>
          </div>
        )}
        {live.length > 0 && (
          <ul className="w-full list-disc pl-5 text-xs text-rose-900">
            {live.map((p) => (
              <li key={p.id}>
                Live on {(p.platforms ?? []).join(", ") || "social"}
                {p.post_urls &&
                  Object.entries(p.post_urls).map(([k, u]) => (
                    <a key={k} href={u} target="_blank" rel="noreferrer noopener" className="ml-2 underline">
                      {k}
                    </a>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {kit.openRequests.map((r, i) =>
          r.response ? (
            <p key={i} className="w-full text-xs text-stone-600">
              <span className="font-medium">You asked:</span> {r.note} — <span className="font-medium">Chairside:</span> {r.response}
            </p>
          ) : null,
        )}
      </footer>
    </article>
  );
}
