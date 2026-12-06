"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveAsset, confirmPhotos, dismissAsset, tweakAsset } from "./actions";

export interface CardItem {
  id: string;
  format: string;
  formatLabel: string;
  topic: string;
  status: string;
  passed: boolean;
  blocker: string | null;
  plannedFor: string | null;
  scheduledFor: string | null;
  preview: string;
  aspect: string;
  downloads: Array<{ label: string; href: string }>;
  detailsHref: string;
  aestheticLabel: string | null;
}

export function AssetCard({ practiceId, item, canApprove }: { practiceId: string; item: CardItem; canApprove: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "tweak" | "download">("idle");
  const [tweak, setTweak] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [setupGap, setSetupGap] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const approved = item.status === "approved";
  const when = item.scheduledFor ?? item.plannedFor;

  const approve = () =>
    start(async () => {
      const r = await approveAsset(practiceId, item.id);
      setMsg({ ok: r.ok, text: r.message });
      setConfirm(r.photosToConfirm ?? null);
      setSetupGap(r.setupGap ?? null);
      if (r.ok) router.refresh();
    });

  return (
    <article className="group flex flex-col overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-stone-200/70 transition hover:shadow-xl">
      <div className={`relative ${item.aspect} overflow-hidden bg-stone-100`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.preview} alt={`${item.formatLabel}: ${item.topic}`} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]" />
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-stone-800 shadow backdrop-blur">{item.formatLabel}</span>
        {approved ? (
          <span className="absolute right-3 top-3 rounded-full bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow">✓ {item.scheduledFor ? "Scheduled" : "Approved"}</span>
        ) : !item.passed ? (
          <span className="absolute right-3 top-3 rounded-full bg-amber-400 px-2.5 py-1 text-[11px] font-semibold text-amber-950 shadow" title={item.blocker ?? undefined}>
            Needs a check
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <p className="line-clamp-1 font-semibold text-stone-900">{item.topic}</p>
          <p className="text-xs text-stone-500">
            {item.aestheticLabel ?? "Brand style"}
            {when ? ` · ${new Date(when).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}` : ""}
          </p>
        </div>

        {mode === "tweak" ? (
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
            className="flex gap-2"
          >
            <input
              autoFocus
              value={tweak}
              onChange={(e) => setTweak(e.target.value)}
              placeholder="make it warmer · swap the photo · shorter"
              className="min-w-0 flex-1 rounded-full border border-stone-300 px-3 py-1.5 text-sm focus:border-sky-500 focus:outline-none"
            />
            <button disabled={pending} className="rounded-full bg-stone-900 px-3 py-1.5 text-sm text-white disabled:opacity-50">
              {pending ? "…" : "Go"}
            </button>
          </form>
        ) : mode === "download" ? (
          <div className="flex flex-wrap gap-2">
            {item.downloads.map((d) => (
              <a key={d.href} href={d.href} className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium text-stone-800 hover:bg-stone-200">
                {d.label}
              </a>
            ))}
            <button onClick={() => setMode("idle")} className="text-xs text-stone-500 underline">
              Close
            </button>
          </div>
        ) : (
          <div className="mt-auto grid grid-cols-3 gap-2">
            {canApprove && !approved ? (
              <button onClick={approve} disabled={pending} className="col-span-3 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 px-3 py-2 text-sm font-semibold text-white shadow disabled:opacity-60">
                {pending ? "Working…" : ["social_post", "carousel", "story"].includes(item.format) ? "Approve & Schedule" : "Approve"}
              </button>
            ) : !approved ? (
              <p className="col-span-3 rounded-full bg-stone-100 px-3 py-2 text-center text-xs text-stone-600">Waiting for a clinician&apos;s approval</p>
            ) : null}
            <button onClick={() => setMode("download")} className="rounded-full border border-stone-200 px-2 py-1.5 text-sm text-stone-700 hover:border-stone-400">
              Download
            </button>
            <button onClick={() => setMode("tweak")} className="rounded-full border border-stone-200 px-2 py-1.5 text-sm text-stone-700 hover:border-stone-400">
              Tweak
            </button>
            <Link href={item.detailsHref} className="rounded-full border border-stone-200 px-2 py-1.5 text-center text-sm text-stone-700 hover:border-stone-400">
              Open
            </Link>
          </div>
        )}

        {confirm && confirm.length > 0 && (
          <div className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-950">
            <div className="flex items-center gap-2">
              {confirm.map((id) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={id} src={`/app/${practiceId}/media/file/${id}/thumb`} alt="Photo to check" className="h-12 w-12 rounded-lg object-cover" />
              ))}
              <p className="text-xs">No faces, names, tattoos or charts visible?</p>
            </div>
            <div className="mt-2 flex gap-2">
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
                className="rounded-full bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Yes, anonymous: approve
              </button>
              <Link href={`/app/${practiceId}/media/${confirm[0]}`} className="rounded-full border border-amber-300 px-3 py-1.5 text-xs">
                Crop or cover first
              </Link>
            </div>
          </div>
        )}
        {setupGap && (
          <Link href={setupGap === "clinicians" ? `/app/${practiceId}/clinicians` : `/app/${practiceId}/onboarding`} className="rounded-2xl bg-sky-50 px-3 py-2 text-xs font-medium text-sky-900 underline">
            {setupGap === "clinicians" ? "Add GDC numbers (one minute, once)" : "Add your NHS/private status (once)"} →
          </Link>
        )}
        {msg && !confirm && <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
        {!approved && (
          <button onClick={() => start(async () => dismissAsset(practiceId, item.id))} className="self-end text-[11px] text-stone-400 hover:text-stone-600">
            Dismiss
          </button>
        )}
      </div>
    </article>
  );
}
