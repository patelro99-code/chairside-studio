"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveKitAction, confirmPhotos, requestEdit, setKitThemeAction, unblockKitAction, withdrawCaseConsent } from "./actions";
import { AssetCard, type CardItem } from "./asset-card";
import type { EditorConfig } from "./editor-sheet";

export type Badge = "passed" | "needs_revision" | "notice" | "needs_signoff";

export interface KitTabView {
  format: string;
  label: string;
  badge: Badge;
  items: Array<CardItem & { findings: Array<{ severity: string; message: string; fix?: string; source?: { label: string; url: string } }>; badge: Badge }>;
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
  /** Set when consent was withdrawn or expired: nothing more leaves Arc. */
  consentBlocked: string | null;
}

const BADGE: Record<Badge, { label: string; cls: string }> = {
  passed: { label: "Passed", cls: "bg-ok-soft text-ok" },
  needs_revision: { label: "Needs revision", cls: "bg-bad-soft text-bad" },
  notice: { label: "Legal notice", cls: "bg-warn-soft text-warn" },
  needs_signoff: { label: "Needs clinician sign-off", cls: "bg-warn-soft text-warn" },
};

export function BadgePill({ badge }: { badge: Badge }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[11px] font-semibold ${BADGE[badge].cls}`}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
      {BADGE[badge].label}
    </span>
  );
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
    <article className="overflow-hidden rounded-2xl border border-line bg-enamel" data-kit={kit.id}>
      <header className="flex flex-wrap items-start justify-between gap-4 px-8 pt-8">
        <div className="min-w-0">
          <p className="label">{kit.isClinical ? "Patient case" : "Campaign"}</p>
          <h3 className="mt-3 font-display text-[1.9rem] font-normal leading-[1.1] text-ink">{kit.title}</h3>
          <p className="mt-2 text-[13px] text-slate">
            {kit.statusLabel}. {kit.total ? `${kit.approvedCount} of ${kit.total} approved. ` : ""}Created {kit.createdLabel}.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(kit.counts) as Badge[])
            .filter((b) => kit.counts[b])
            .map((b) => (
              <span key={b} className={`rounded-full px-2.5 py-[3px] text-[11px] font-semibold ${BADGE[b].cls}`}>
                {kit.counts[b]} {BADGE[b].label.toLowerCase()}
              </span>
            ))}
        </div>
      </header>

      {blocked && (
        <div className="mx-8 mt-6 rounded-xl border border-bad/25 bg-bad-soft px-5 py-4 text-sm text-bad" role="status">
          <strong>Blocked:</strong> {kit.consentBlocked}. Nothing from this campaign can be scheduled, downloaded or sent to an editor. Anything already posted
          should be taken down.
          {canApproveClinical && (
            <p className="mt-3 text-ink">
              If the patient has consented again, you can{" "}
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await unblockKitAction(practiceId, kit.id, "Patient consented again");
                    setMsg({ ok: r.ok, text: r.message });
                    router.refresh();
                  })
                }
                className="font-medium underline underline-offset-2 disabled:opacity-50"
              >
                unblock this campaign
              </button>
              . Its approved designs go back for review.
            </p>
          )}
        </div>
      )}

      {(kit.cover || kit.risk || kit.disclosures.length > 0) && (
        <div className="mx-8 mt-6 grid gap-x-10 gap-y-4 border-y border-line py-5 text-sm sm:grid-cols-2">
          {kit.cover && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-deep">Factual cover</p>
              <p className="mt-1.5 font-display text-[1.15rem] text-ink">{kit.cover.heading}</p>
              <p className="text-slate">{kit.cover.body}</p>
            </div>
          )}
          {kit.risk && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-deep">Risks &amp; alternatives</p>
              <p className="mt-1.5 font-display text-[1.15rem] text-ink">{kit.risk.heading}</p>
              <p className="line-clamp-3 text-slate">{kit.risk.body}</p>
            </div>
          )}
          {kit.disclosures.length > 0 && (
            <p className="text-xs leading-relaxed text-slate sm:col-span-2">
              <span className="font-semibold text-ink">On every design:</span> {kit.disclosures.map((d) => d.replace(/[.\s]+$/, "")).join(". ")}.
            </p>
          )}
        </div>
      )}

      <nav className={`mt-6 flex gap-6${blocked ? " hidden" : ""} overflow-x-auto border-b border-line px-8`} role="tablist" aria-label="Formats">
        {kit.tabs.map((t, i) => (
          <button
            key={t.format}
            role="tab"
            aria-selected={i === tab}
            onClick={() => setTab(i)}
            className={`-mb-px flex shrink-0 items-center gap-2 border-b py-3 text-[13px] ${i === tab ? "border-ink font-semibold text-ink" : "border-transparent text-slate hover:text-ink"}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${t.badge === "passed" ? "bg-ok" : t.badge === "needs_revision" ? "bg-bad" : "bg-warn"}`} aria-hidden />
            {t.label}
          </button>
        ))}
      </nav>

      {active && !blocked && (
        <div className="grid gap-8 px-8 py-8 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <div className="space-y-4">
            {active.items.map((it) => (
              <AssetCard key={it.id} practiceId={practiceId} item={it} canApprove={canCreate} isClinical={canApproveClinical} editors={editors} />
            ))}
          </div>
          <div className="space-y-4 text-sm">
            {active.items.map((it) => (
              <div key={it.id}>
                <div className="flex items-center gap-2">
                  <BadgePill badge={it.badge} />
                  {it.scheduledFor && <span className="text-xs text-slate/80">Scheduled {new Date(it.scheduledFor).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</span>}
                </div>
                {it.findings.length > 0 ? (
                  <ul className="mt-3 space-y-2">
                    {it.findings.map((f, i) => (
                      <li key={i} className={`border-l-2 py-1 pl-3 ${f.severity === "block" ? "border-bad text-ink" : "border-warn text-ink"}`}>
                        {f.message}
                        {f.fix && <span className="mt-1 block text-xs text-slate">What to do: {f.fix}</span>}
                        {f.source && (
                          <a href={f.source.url} target="_blank" rel="noreferrer" className="mt-1 block text-xs text-slate underline underline-offset-2">
                            {f.source.label}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-slate">No notices. {it.needsClinician ? "The owner or a clinician still approves it before anything leaves Arc." : ""}</p>
                )}
              </div>
            ))}
            <p className="text-xs leading-relaxed text-slate">Edit the wording from the ⋯ menu on each design. Before/after photos stay as taken: crop and framing only.</p>
          </div>
        </div>
      )}

      <footer className="flex flex-wrap items-center gap-3 border-t border-line bg-surface px-8 py-5">
        {!blocked && kit.primary.action === "approve" && (
          <button onClick={approve} disabled={pending} className="rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-surface hover:bg-ink/90 disabled:opacity-50">
            {pending ? "Approving…" : kit.primary.label}
          </button>
        )}
        {!blocked && (kit.primary.action === "wait" || kit.primary.action === "fix" || kit.primary.action === "none") && <span className="text-sm text-slate">{kit.primary.label}</span>}
        {!blocked && kit.canDownload && (
          <a href={kit.packHref} className={kit.primary.action === "download" ? "rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-surface hover:bg-ink/90" : "rounded-full px-4 py-2 text-sm font-medium text-ink ring-1 ring-ink/15 hover:ring-ink/35"}>
            Download pack (.zip)
          </a>
        )}
        {canCreate && (
          <button onClick={() => setAsking((a) => !a)} className="rounded-full px-4 py-2 text-sm text-ink/80 hover:bg-parchment hover:text-ink">
            Request an edit
          </button>
        )}
        {canCreate && kit.caseId && kit.isClinical && !blocked && (
          <button onClick={() => setWithdrawing((w) => !w)} className="rounded-full px-4 py-2 text-sm text-bad hover:bg-bad-soft">
            Withdraw consent
          </button>
        )}
        {canCreate && !blocked && !["approved", "scheduled"].includes(kit.status) && (
          <span className="ml-auto flex items-center gap-2 text-xs text-slate">
            <label className="flex items-center gap-1.5">
              Campaign colour
              <input type="color" value={colour} onChange={(e) => setColour(e.target.value.toUpperCase())} className="h-7 w-9 cursor-pointer rounded border border-line bg-enamel" aria-label="Campaign colour" />
            </label>
            <button onClick={() => applyColour(colour)} disabled={pending || colour === (kit.themeAccent ?? kit.brandPrimary)} className="rounded-full px-3 py-1 ring-1 ring-line hover:bg-parchment disabled:opacity-40">
              Apply
            </button>
            {kit.themeAccent && (
              <button onClick={() => applyColour(null)} disabled={pending} className="rounded-full px-3 py-1 hover:bg-parchment">
                Use Brand Kit
              </button>
            )}
          </span>
        )}
        {kit.openRequests.length > 0 && <span className="text-xs text-slate/80">{kit.openRequests.length} edit request{kit.openRequests.length === 1 ? "" : "s"} with our team</span>}
        {msg && <p className={`w-full text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
        {photos && (
          <div className="w-full rounded-xl border border-warn/25 bg-warn-soft px-5 py-4 text-sm text-ink">
            Check the photos in this campaign show nothing that identifies the patient (no full face unless they consented, no names or charts).
            <button onClick={confirmAndApprove} disabled={pending} className="ml-3 rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-surface disabled:opacity-50">
              They&apos;re fine, approve
            </button>
          </div>
        )}
        {asking && (
          <div className="w-full">
            <label htmlFor={`req-${kit.id}`} className="text-xs text-slate/80">
              What should we change{active ? ` (${active.label})` : ""}? Our team picks this up and replies here.
            </label>
            <textarea id={`req-${kit.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={900} rows={2} className="mt-1 w-full px-3 py-2 text-sm" />
            <button onClick={sendRequest} disabled={pending || note.trim().length < 3} className="mt-2 rounded-full bg-ink px-4 py-1.5 text-xs font-medium text-surface disabled:opacity-50">
              Send request
            </button>
          </div>
        )}
        {withdrawing && (
          <div className="w-full rounded-xl border border-bad/25 bg-bad-soft p-5 text-sm text-ink">
            <p>
              This stops everything from this patient&apos;s case: queued posts are cancelled and nothing can be downloaded or scheduled. Posts that are already live
              are listed for you to take down.
            </p>
            <label htmlFor={`why-${kit.id}`} className="mt-2 block text-xs">
              Note (optional)
            </label>
            <input id={`why-${kit.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="mt-1 w-full px-3 py-2 text-sm" />
            <button onClick={withdraw} disabled={pending} className="mt-2 rounded-full bg-bad px-4 py-1.5 text-xs font-semibold text-surface disabled:opacity-50">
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
            <p key={i} className="w-full text-xs text-slate">
              <span className="font-medium">You asked:</span> {r.note} — <span className="font-medium">Arc:</span> {r.response}
            </p>
          ) : null,
        )}
      </footer>
    </article>
  );
}
