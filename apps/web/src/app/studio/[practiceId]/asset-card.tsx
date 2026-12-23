"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { statusLabel } from "@/lib/waiting";
import { approveAsset, confirmDisclosures, confirmPhotos, dismissAsset, tweakAsset } from "./actions";
import { EditorSheet, type EditorConfig } from "./editor-sheet";

export interface CardItem {
  id: string;
  format: string;
  formatLabel: string;
  topic: string;
  status: string;
  passed: boolean;
  rating: "green" | "amber" | "red" | null;
  /** Clinical claim, patient case or offer: only the owner or a clinician can approve. */
  needsClinician: boolean;
  blocker: string | null;
  plannedFor: string | null;
  scheduledFor: string | null;
  preview: string;
  aspect: string;
  downloads: Array<{ label: string; href: string }>;
  detailsHref: string;
  aestheticLabel: string | null;
  aesthetic: string | null;
  title: string;
  callToAction: string;
  frames: Array<{ heading: string; body: string }>;
  hasPhoto: boolean;
  editedVia: string | null;
  canvaOpen: boolean;
}

const SCHEDULABLE = ["social_post", "carousel", "story"];

export function AssetCard({ practiceId, item, canApprove, isClinical, editors, autoOpenEditor = false }: { practiceId: string; item: CardItem; canApprove: boolean; isClinical: boolean; editors: EditorConfig; autoOpenEditor?: boolean }) {
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<"idle" | "tweak" | "download">("idle");
  const [editing, setEditing] = useState(autoOpenEditor);
  const [tweak, setTweak] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [disclosure, setDisclosure] = useState(false);
  const [setupGap, setSetupGap] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const menuRef = useRef<HTMLDivElement>(null);
  const approved = item.status === "approved";
  const name = `${item.topic}, ${item.formatLabel.toLowerCase()}`;
  const when = item.scheduledFor ?? item.plannedFor;

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const approve = () =>
    start(async () => {
      const r = await approveAsset(practiceId, item.id);
      setMsg(r.ok || (!r.photosToConfirm && !r.confirmDisclosures && !r.setupGap) ? { ok: r.ok, text: r.message } : null);
      setConfirm(r.photosToConfirm ?? null);
      setDisclosure(Boolean(r.confirmDisclosures));
      setSetupGap(r.setupGap ?? null);
      if (r.ok) router.refresh();
    });

  const primary = approved
    ? { label: "Download", onClick: () => setMode(mode === "download" ? "idle" : "download") }
    : canApprove && item.passed && (item.rating === "green" || item.rating === null) && (isClinical || !item.needsClinician)
      ? { label: SCHEDULABLE.includes(item.format) ? "Approve & schedule" : "Approve", onClick: approve }
      : null;

  return (
    <article className="group flex flex-col">
      <button onClick={() => setEditing(true)} className={`relative ${item.aspect} overflow-hidden rounded-2xl bg-parchment ring-1 ring-line transition group-hover:ring-ink/25`} aria-label={`Edit ${name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.preview} alt={`${item.formatLabel}: ${item.topic}`} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.015]" />
        <span className="absolute inset-x-0 bottom-0 flex translate-y-2 justify-center pb-3 opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100">
          <span className="rounded-full bg-enamel/95 px-3 py-1 text-xs font-medium text-ink shadow-lg backdrop-blur">Edit</span>
        </span>
      </button>

      <div className="mt-3 flex flex-col gap-2.5 px-1">
        <div className="min-w-0">
          <p className="line-clamp-2 text-[15px] font-medium leading-snug">{item.topic}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate/80">
            {statusLabel({ status: item.status, compliance_passed: item.passed, compliance: { rating: item.rating } })} · {item.formatLabel}
            {item.editedVia ? ` · edited in ${item.editedVia === "canva" ? "Canva" : "Adobe Express"}` : ""}
            {when ? ` · ${new Date(when).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}` : ""}
          </p>
        </div>
        <div className="relative flex items-center gap-1" ref={menuRef}>
          {primary && (
            <button onClick={primary.onClick} disabled={pending} aria-label={`${primary.label}: ${name}`} className="h-8 rounded-full bg-ink px-3.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-50">
              {pending ? "…" : primary.label}
            </button>
          )}
          {!approved && (!item.passed || item.rating === "amber" || item.rating === "red") && (
            <Link href={`${item.detailsHref}#notice`} aria-label={`${!item.passed ? "Must change" : item.rating === "red" ? "Red notice" : "Amber notice"}: ${name}`} className={`inline-flex h-8 items-center rounded-full px-3.5 text-xs font-medium ring-1 ${item.rating === "amber" && item.passed ? "text-warn ring-warn/40" : "text-bad ring-bad/40"}`}>
              {!item.passed ? "Must change" : item.rating === "red" ? "Red notice" : "Amber notice"}
            </Link>
          )}
          {!approved && item.passed && item.rating === "green" && item.needsClinician && !isClinical && <span className="text-xs text-slate/80">Waiting for the owner or a clinician</span>}
          <button onClick={() => setMenu((m) => !m)} aria-label={`More actions for ${name}`} aria-expanded={menu} className="grid h-8 w-8 place-items-center rounded-full text-slate/80 hover:bg-parchment hover:text-ink">
            ⋯
          </button>
          {menu && (
            <div className="absolute left-0 top-9 z-20 w-48 rounded-2xl bg-enamel p-1.5 text-sm shadow-[0_24px_48px_-24px_rgba(27,37,51,0.35)] ring-1 ring-line">
              {[
                ["Edit design", () => setEditing(true)],
                ["Tweak with a prompt", () => setMode("tweak")],
              ].map(([label, fn]) => (
                <button key={label as string} onClick={() => { setMenu(false); (fn as () => void)(); }} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-parchment">
                  {label as string}
                </button>
              ))}
              <Link href={item.detailsHref} className="block rounded-xl px-3 py-2 hover:bg-parchment">
                Details &amp; video
              </Link>
              {!approved && (
                <button onClick={() => { setMenu(false); start(async () => dismissAsset(practiceId, item.id)); }} className="block w-full rounded-xl px-3 py-2 text-left text-slate/80 hover:bg-parchment">
                  Dismiss
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {mode === "tweak" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await tweakAsset(practiceId, item.id, tweak);
              setMsg({ ok: r.ok, text: r.message });
              if (r.ok) {
                setTweak("");
                setMode("idle");
                router.refresh();
              }
            });
          }}
          className="mt-3 flex gap-2 px-1"
        >
          <input autoFocus aria-label={`What to change in ${name}`} value={tweak} onChange={(e) => setTweak(e.target.value)} placeholder="Make it warmer · swap the photo · shorter" className="h-9 min-w-0 flex-1 px-3 text-sm" />
          <button disabled={pending} className="h-9 rounded-full bg-ink px-4 text-xs font-medium text-surface disabled:opacity-50">
            Go
          </button>
        </form>
      )}
      {mode === "download" && (
        <div className="mt-3 flex flex-wrap gap-1.5 px-1">
          {item.downloads.map((d) => (
            <a key={d.href} href={d.href} aria-label={`${d.label}: ${name}`} className="rounded-full bg-enamel px-3 py-1 text-xs font-medium ring-1 ring-line hover:ring-ink/30">
              {d.label}
            </a>
          ))}
        </div>
      )}

      {confirm && confirm.length > 0 && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-warn-soft p-3 text-xs text-ink">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/app/${practiceId}/media/file/${confirm[0]}/thumb`} alt="Photo to check" className="h-10 w-10 rounded-lg object-cover" />
          <span className="flex-1">Nothing identifying in the photo?</span>
          <button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await confirmPhotos(practiceId, confirm);
                if (!r.ok) return setMsg({ ok: false, text: r.message });
                setConfirm(null);
                approve();
              })
            }
            className="rounded-full bg-ink px-3 py-1.5 font-medium text-surface"
          >
            Yes, approve
          </button>
        </div>
      )}
      {disclosure && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-warn-soft p-3 text-xs text-ink">
          <span className="flex-1">It was finished outside Arc, so Arc can&apos;t read it. Have you read every word, and are the practice details still visible?</span>
          <button
            disabled={pending}
            onClick={() =>
              start(async () => {
                await confirmDisclosures(practiceId, item.id);
                setDisclosure(false);
                approve();
              })
            }
            className="rounded-full bg-ink px-3 py-1.5 font-medium text-surface"
          >
            Yes, approve
          </button>
        </div>
      )}
      {setupGap && (
        <Link href={setupGap === "clinicians" ? `/app/${practiceId}/clinicians` : `/app/${practiceId}/onboarding`} className="mt-3 block rounded-2xl bg-parchment px-3 py-2.5 text-xs font-medium text-ink">
          {setupGap === "clinicians" ? "Add your GDC numbers once to approve" : "Add your NHS/private status once to approve"} →
        </Link>
      )}
      {!approved && !item.passed && !confirm && !disclosure && !setupGap && item.blocker && <p className="mt-2 px-1 text-xs text-warn">{item.blocker}</p>}
      {msg && <p className={`mt-2 px-1 text-xs ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}

      {editing && <EditorSheet practiceId={practiceId} item={item} editors={editors} onClose={() => setEditing(false)} />}
    </article>
  );
}
