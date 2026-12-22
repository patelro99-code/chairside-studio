"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { autoConnectFolder, runWeeklyNow, setAutopilot, simulatePhotoDrop, syncNow } from "@/app/studio/[practiceId]/actions";

export interface DrawerState {
  practiceId: string;
  isOwner: boolean;
  isClinical: boolean;
  showBilling: boolean;
  pro: boolean;
  autopilotWeekly: boolean;
  autopilotMode: "one_tap" | "full";
  watch: { folder: string; provider: string; lastSynced: string | null; error: string | null; auto: boolean } | null;
  connections: Array<{ provider: string; label: string; live: boolean; connected: boolean }>;
  sandboxPhotos: boolean;
}

function Toggle({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 rounded-full transition ${checked ? "bg-ink" : "bg-stone-300"} disabled:opacity-40`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-enamel shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line py-5 first:border-t-0">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate/70">{title}</h3>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

export function SettingsDrawer({ s }: { s: DrawerState }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r);
      router.refresh();
    });
  const base = `/app/${s.practiceId}`;
  const links: Array<[string, string, boolean]> = [
    ["Brand Kit", `${base}/brand`, true],
    ["Labels and region", `/studio/${s.practiceId}/labels`, true],
    ["Photo library", `${base}/media`, true],
    ["Schedule", `${base}/schedule`, true],
    ["Analytics", `${base}/analytics`, true],
    ["All content", `${base}/content`, true],
    ["Clinicians", `${base}/clinicians`, true],
    ["Clinical Vault", `${base}/vault`, s.isClinical],
    ["Team", `${base}/team`, s.isOwner],
    ["Billing", `${base}/billing`, s.showBilling && s.isOwner],
    ["Legal notices", `/studio/${s.practiceId}/notices`, true],
  ];

  return (
    <>
      <button onClick={() => setOpen(true)} className="h-9 rounded-full bg-enamel px-4 text-sm font-medium ring-1 ring-line hover:ring-ink/30">
        Settings
      </button>
      {open &&
        typeof document !== "undefined" &&
        // Portalled to <body>: the sticky header's backdrop blur would otherwise
        // trap this fixed panel inside the header's height.
        createPortal(
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Settings">
          <button aria-label="Close settings" onClick={() => setOpen(false)} className="absolute inset-0 bg-ink/20 backdrop-blur-[2px]" />
          <aside className="relative h-full w-full max-w-sm overflow-y-auto bg-enamel px-6 pb-10 pt-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Settings</h2>
              <button onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-full text-slate/80 hover:bg-parchment" aria-label="Close">
                ✕
              </button>
            </div>

            <nav className="mt-4 grid grid-cols-2 gap-1.5">
              {links
                .filter(([, , show]) => show)
                .map(([label, href]) => (
                  <Link key={href} href={href} onClick={() => setOpen(false)} className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink/80 ring-1 ring-line hover:bg-parchment hover:text-ink">
                    {label}
                  </Link>
                ))}
            </nav>

            <Section title="Autopilot">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Weekly content pack</p>
                  <p className="text-xs text-slate/80">Posts, a story and a TV slide every Monday.</p>
                </div>
                <Toggle label="Weekly content pack" checked={s.autopilotWeekly} disabled={!s.isOwner || pending} onChange={(v) => run(() => setAutopilot(s.practiceId, { weekly: v }))} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Post automatically</p>
                  <p className="text-xs text-slate/80">Only plain content with no photos of your own, no clinical claims, no offers and no legal notice. A named person approves the rest.</p>
                </div>
                <Toggle label="Post automatically" checked={s.autopilotMode === "full"} disabled={!s.isOwner || pending} onChange={(v) => run(() => setAutopilot(s.practiceId, { mode: v ? "full" : "one_tap" }))} />
              </div>
              <button disabled={pending} onClick={() => run(() => runWeeklyNow(s.practiceId))} className="text-sm font-medium text-teal-700 hover:underline disabled:opacity-50">
                {pending ? "Working…" : "Make this week's pack now"}
              </button>
            </Section>

            <Section title="Photo sync">
              <p className="text-sm text-slate">
                {s.watch ? (
                  <>
                    Watching <strong className="text-ink">{s.watch.folder}</strong>
                    {s.watch.lastSynced ? `, checked ${new Date(s.watch.lastSynced).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" })}` : ""}.
                    {s.watch.error && <span className="block text-bad">{s.watch.error}</span>}
                  </>
                ) : (
                  "Connect a cloud drive once. New clinical photos import automatically, cleaned and tagged."
                )}
              </p>
              <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
                {s.connections.map((c) => (
                  <li key={c.provider} className="flex items-center justify-between px-3 py-2.5 text-sm">
                    <span>
                      {c.label}
                      {!c.live && <span className="ml-1.5 text-[10px] uppercase text-slate/70">sandbox</span>}
                    </span>
                    {c.connected ? (
                      s.isClinical && (
                        <button disabled={pending} onClick={() => run(() => autoConnectFolder(s.practiceId, c.provider as never))} className="text-xs font-semibold text-teal-700 hover:underline">
                          Find photo folder
                        </button>
                      )
                    ) : (
                      <a href={`/api/connectors/${c.provider}/start?practice=${s.practiceId}&purpose=watch`} className="text-xs font-semibold text-teal-700 hover:underline">
                        Connect
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {s.isClinical && (
                <div className="flex gap-4">
                  {s.watch && (
                    <button disabled={pending} onClick={() => run(() => syncNow(s.practiceId))} className="text-sm font-medium text-teal-700 hover:underline disabled:opacity-50">
                      Sync now
                    </button>
                  )}
                  {s.sandboxPhotos && (
                    <button disabled={pending} onClick={() => run(() => simulatePhotoDrop(s.practiceId))} className="text-sm font-medium text-slate hover:underline disabled:opacity-50">
                      Simulate a new photo
                    </button>
                  )}
                </div>
              )}
            </Section>

            <Section title="Design editors">
              <div className="flex items-center justify-between rounded-2xl p-3 ring-1 ring-line">
                <div>
                  <p className="text-sm font-medium">Canva &amp; Adobe Express</p>
                  <p className="text-xs text-slate/80">Open any design in a full editor and bring it back.</p>
                </div>
                {s.pro ? <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">Included</span> : <span className="rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 px-2.5 py-1 text-[11px] font-semibold text-surface">Studio Pro</span>}
              </div>
            </Section>

            {msg && <p className={`mt-2 rounded-xl px-3 py-2 text-sm ${msg.ok ? "bg-ok-soft text-ok" : "bg-rose-50 text-rose-900"}`}>{msg.message}</p>}
          </aside>
        </div>,
          document.body,
        )}
    </>
  );
}
