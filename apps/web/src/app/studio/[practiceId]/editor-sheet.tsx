"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { bringBackCanva, editInCanva, quickEdit, revertDesign, saveFromAdobe } from "./actions";
import type { CardItem } from "./asset-card";

export interface EditorConfig {
  canva: "live" | "sandbox" | "locked";
  adobe: "live" | "sandbox" | "locked";
  adobeClientId: string | null;
}

const STYLES: Array<{ key: string; label: string; swatch: string }> = [
  { key: "modern_editorial", label: "Editorial", swatch: "bg-gradient-to-br from-stone-50 to-stone-200" },
  { key: "vibrant_clinic", label: "Vibrant", swatch: "bg-gradient-to-br from-teal-500 to-sky-500" },
  { key: "warm_family", label: "Warm", swatch: "bg-gradient-to-br from-orange-100 to-rose-200" },
  { key: "luxury_minimalist", label: "Luxury", swatch: "bg-gradient-to-br from-slate-800 to-slate-950" },
];

declare global {
  interface Window {
    CCEverywhere?: { initialize: (host: Record<string, unknown>, config?: Record<string, unknown>) => Promise<{ editor: { createWithAsset: (doc: unknown, app: unknown, exp: unknown) => void } }> };
  }
}

async function loadAdobe(clientId: string) {
  if (!window.CCEverywhere) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cc-embed.adobe.com/sdk/v4/CCEverywhere.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Adobe Express couldn't load."));
      document.head.appendChild(s);
    });
  }
  return window.CCEverywhere!.initialize({ clientId, appName: "Arc" }, {});
}

async function toDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}

export function EditorSheet({ practiceId, item, editors, onClose }: { practiceId: string; item: CardItem; editors: EditorConfig; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(item.title);
  const [frames, setFrames] = useState(item.frames);
  const [cta, setCta] = useState(item.callToAction);
  const [style, setStyle] = useState<string | null>(item.aesthetic);
  const [accent, setAccent] = useState<string | null>(null);
  const [photo, setPhoto] = useState(item.hasPhoto);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState(item.preview);
  const [pending, start] = useTransition();
  const external = Boolean(item.editedVia);

  const save = () =>
    start(async () => {
      const r = await quickEdit(practiceId, item.id, { title, frames, callToAction: cta, aesthetic: style as never, accent, showPhoto: photo });
      setMsg({ ok: r.ok, text: r.message });
      setPreview(`${item.preview.split("&v=")[0]}&v=${Date.now()}`);
      router.refresh();
    });

  const canva = () =>
    start(async () => {
      const r = await editInCanva(practiceId, item.id);
      if (r.connect) window.location.href = r.connect;
      else if (r.url) window.open(r.url, "_blank", "noopener");
      setMsg({ ok: r.ok || Boolean(r.connect), text: r.message });
    });

  const adobe = () =>
    start(async () => {
      try {
        const { editor } = await loadAdobe(editors.adobeClientId!);
        const data = await toDataUrl(`${item.downloads[0]?.href ?? item.preview}`);
        editor.createWithAsset(
          { asset: { data, dataType: "base64", type: "image" } },
          {
            callbacks: {
              onPublish: async (_intent: unknown, params: { asset?: Array<{ data: string }> }) => {
                const urls = (params.asset ?? []).map((a) => a.data).filter(Boolean);
                const r = await saveFromAdobe(practiceId, item.id, urls);
                setMsg({ ok: r.ok, text: r.message });
                router.refresh();
              },
            },
          },
          [{ id: "save-to-chairside", label: "Save to Arc", action: { target: "publish" }, style: { uiType: "button" } }],
        );
      } catch (e) {
        setMsg({ ok: false, text: (e as Error).message });
      }
    });

  const ExtButton = ({ label, state, onClick }: { label: string; state: EditorConfig["canva"]; onClick: () => void }) => (
    <button
      onClick={onClick}
      disabled={state !== "live" || pending}
      title={state === "locked" ? "Part of Studio Pro" : state === "sandbox" ? "Available once connected" : undefined}
      className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-enamel text-sm font-medium ring-1 ring-line hover:ring-ink/30 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {label}
      {state === "locked" && <span className="rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 px-2 py-0.5 text-[10px] font-semibold text-surface">Pro</span>}
      {state === "sandbox" && <span className="text-[10px] uppercase text-slate/70">soon</span>}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Edit design">
      <button aria-label="Close editor" onClick={onClose} className="absolute inset-0 bg-ink/30 backdrop-blur-sm" />
      <div className="relative m-auto grid max-h-[92vh] w-[min(1100px,94vw)] overflow-hidden rounded-[28px] bg-surface shadow-2xl lg:grid-cols-[1.1fr_1fr]">
        <div className="flex items-center justify-center bg-parchment p-6 lg:p-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Design preview" className={`max-h-[78vh] w-auto rounded-2xl shadow-xl ${item.aspect}`} />
        </div>
        <div className="flex max-h-[92vh] flex-col overflow-y-auto">
          <div className="flex items-center justify-between px-6 pt-5">
            <h2 className="text-lg font-semibold">Edit design</h2>
            <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full text-slate/80 hover:bg-stone-200" aria-label="Close">
              ✕
            </button>
          </div>

          <div className="flex-1 space-y-5 px-6 py-5">
            {external ? (
              <p className="rounded-2xl bg-enamel p-4 text-sm text-slate ring-1 ring-line">
                This design was finished in {item.editedVia === "canva" ? "Canva" : "Adobe Express"}. Edit it there, or go back to the Arc version.
              </p>
            ) : (
              <>
                <label className="block text-xs font-medium text-slate/80">
                  Title
                  <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 h-10 w-full px-3 text-sm text-ink" />
                </label>
                {frames.slice(0, 8).map((f, i) => (
                  <fieldset key={i} className="space-y-1.5">
                    <legend className="text-xs font-medium text-slate">{frames.length > 1 ? `Slide ${i + 1} of ${frames.length}` : "Words on the picture"}</legend>
                    <label className="block text-xs text-slate">
                    Heading
                    <input value={f.heading} onChange={(e) => setFrames(frames.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)))} className="mt-1 h-10 w-full px-3 text-sm font-medium text-ink" />
                    </label>
                    <label className="block text-xs text-slate">
                    Text
                    <textarea rows={2} value={f.body} onChange={(e) => setFrames(frames.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} className="mt-1 w-full px-3 py-2 text-sm text-ink" />
                    </label>
                  </fieldset>
                ))}
                <label className="block text-xs font-medium text-slate/80">
                  Call to action
                  <input value={cta} onChange={(e) => setCta(e.target.value)} className="mt-1 h-10 w-full px-3 text-sm text-ink" />
                </label>
                <div>
                  <p className="text-xs font-medium text-slate/80">Style</p>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {STYLES.map((s) => (
                      <button key={s.key} onClick={() => setStyle(s.key)} className={`rounded-2xl p-1.5 text-xs ring-1 transition ${style === s.key ? "ring-2 ring-ink" : "ring-line hover:ring-ink/30"}`}>
                        <span className={`block h-10 rounded-xl ${s.swatch}`} />
                        <span className="mt-1 block">{s.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-3 text-sm">
                    <input type="color" value={accent ?? "#0B1220"} onChange={(e) => setAccent(e.target.value)} className="h-8 w-8 cursor-pointer rounded-full border-0 bg-transparent" aria-label="Accent colour" />
                    {accent ? "Custom colour" : "Brand colours"}
                    {accent && (
                      <button onClick={() => setAccent(null)} className="text-xs text-slate/80 underline">
                        reset
                      </button>
                    )}
                  </label>
                  {item.hasPhoto && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} className="h-4 w-4 accent-ink" /> Photo
                    </label>
                  )}
                </div>
                <p className="text-xs text-slate/70">The compliance line is added automatically and always stays readable.</p>
              </>
            )}

            <div className="border-t border-line pt-5">
              <p className="text-xs font-medium text-slate/80">Open in a full editor</p>
              <div className="mt-2 flex gap-2">
                <ExtButton label="Canva" state={editors.canva} onClick={canva} />
                <ExtButton label="Adobe Express" state={editors.adobe} onClick={adobe} />
              </div>
              {item.canvaOpen && editors.canva === "live" && (
                <button
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await bringBackCanva(practiceId, item.id);
                      setMsg({ ok: r.ok, text: r.message });
                      setPreview(`${item.preview.split("&v=")[0]}&v=${Date.now()}`);
                      router.refresh();
                    })
                  }
                  className="mt-3 text-sm font-medium text-teal-700 hover:underline"
                >
                  Bring back from Canva
                </button>
              )}
              {external && (
                <button disabled={pending} onClick={() => start(async () => { const r = await revertDesign(practiceId, item.id); setMsg({ ok: r.ok, text: r.message }); router.refresh(); onClose(); })} className="mt-3 block text-sm text-slate/80 hover:underline">
                  Revert to the Arc design
                </button>
              )}
            </div>
          </div>

          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-surface px-6 py-4">
            <p className={`text-xs ${msg ? (msg.ok ? "text-ok" : "text-bad") : "text-transparent"}`}>{msg?.text ?? "."}</p>
            {!external && (
              <button onClick={save} disabled={pending} className="h-10 rounded-full bg-ink px-6 text-sm font-medium text-surface hover:bg-ink/90 disabled:opacity-50">
                {pending ? "Saving…" : "Save"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
