"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { autoConnectFolder, runWeeklyNow, setAutopilot, simulatePhotoDrop, syncNow } from "./actions";

export interface DrawerState {
  practiceId: string;
  isOwner: boolean;
  isClinical: boolean;
  showBilling: boolean;
  autopilotWeekly: boolean;
  autopilotMode: "one_tap" | "full";
  watch: { folder: string; provider: string; lastSynced: string | null; error: string | null; auto: boolean } | null;
  connections: Array<{ provider: string; label: string; live: boolean; connected: boolean }>;
  sandboxPhotos: boolean;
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
  const links: Array<[string, string, string]> = [
    ["🎨", "Brand Kit", `${base}/brand`],
    ["🖼️", "Photo library", `${base}/media`],
    ["📅", "Schedule", `${base}/schedule`],
    ["📈", "Analytics", `${base}/analytics`],
    ["🗂️", "All content", `${base}/content`],
    ["🩺", "Clinicians & GDC numbers", `${base}/clinicians`],
    ...(s.isClinical ? ([["🔐", "Clinical Vault", `${base}/vault`]] as Array<[string, string, string]>) : []),
    ...(s.isOwner ? ([["👥", "Team", `${base}/team`]] as Array<[string, string, string]>) : []),
    ...(s.showBilling ? ([["💳", "Billing", `${base}/billing`]] as Array<[string, string, string]>) : []),
  ];

  return (
    <>
      <button onClick={() => setOpen(true)} className="flex items-center gap-2 rounded-full border border-stone-200 bg-white/80 px-4 py-2 text-sm font-medium text-stone-700 shadow-sm backdrop-blur hover:border-stone-400">
        <span aria-hidden>⚙️</span> Settings
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Settings">
          <button aria-label="Close settings" onClick={() => setOpen(false)} className="absolute inset-0 bg-stone-900/30 backdrop-blur-sm" />
          <aside className="relative h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">Settings</h2>
              <button onClick={() => setOpen(false)} className="rounded-full p-2 text-stone-500 hover:bg-stone-100" aria-label="Close">
                ✕
              </button>
            </div>

            <section className="mt-6 rounded-2xl bg-gradient-to-br from-violet-50 to-sky-50 p-4">
              <h3 className="font-semibold">🤖 Autopilot</h3>
              <p className="mt-1 text-sm text-stone-600">A fresh weekly pack of goodwill posts, a story and a TV slide, drafted every Monday from new photos and seasonal topics.</p>
              <label className="mt-3 flex items-center justify-between text-sm">
                <span>Weekly content pack</span>
                <input type="checkbox" disabled={!s.isOwner || pending} checked={s.autopilotWeekly} onChange={(e) => run(() => setAutopilot(s.practiceId, { weekly: e.target.checked }))} className="h-5 w-5 accent-violet-600" />
              </label>
              <label className="mt-2 flex items-center justify-between gap-3 text-sm">
                <span>When designs are ready</span>
                <select disabled={!s.isOwner || pending} value={s.autopilotMode} onChange={(e) => run(() => setAutopilot(s.practiceId, { mode: e.target.value as "one_tap" | "full" }))} className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-sm">
                  <option value="one_tap">Wait for my one-tap approval</option>
                  <option value="full">Approve &amp; post automatically if every check passes</option>
                </select>
              </label>
              <button disabled={pending} onClick={() => run(() => runWeeklyNow(s.practiceId))} className="mt-3 rounded-full bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                {pending ? "Working…" : "Make this week's pack now"}
              </button>
              {!s.isOwner && <p className="mt-2 text-xs text-stone-500">Only practice owners can change Autopilot.</p>}
            </section>

            <section className="mt-4 rounded-2xl bg-gradient-to-br from-teal-50 to-emerald-50 p-4">
              <h3 className="font-semibold">☁️ Photo sync</h3>
              {s.watch ? (
                <p className="mt-1 text-sm text-stone-700">
                  Watching <strong>{s.watch.folder}</strong>
                  {s.watch.auto ? " (auto-detected)" : ""}. {s.watch.lastSynced ? `Last checked ${new Date(s.watch.lastSynced).toLocaleString("en-GB", { timeZone: "Europe/London" })}.` : ""}
                  {s.watch.error && <span className="block text-rose-700">{s.watch.error}</span>}
                </p>
              ) : (
                <p className="mt-1 text-sm text-stone-600">Connect your cloud drive once. We find your clinical photo folder and import new photos automatically, with metadata removed and treatments tagged.</p>
              )}
              <div className="mt-3 space-y-2">
                {s.connections.map((c) => (
                  <div key={c.provider} className="flex items-center justify-between text-sm">
                    <span>
                      {c.label}
                      {!c.live && <span className="ml-1 rounded bg-white px-1.5 text-[10px] uppercase text-stone-500">sandbox</span>}
                    </span>
                    {c.connected ? (
                      s.isClinical && (
                        <button disabled={pending} onClick={() => run(() => autoConnectFolder(s.practiceId, c.provider as never))} className="text-xs font-semibold text-teal-700 underline">
                          Find my photo folder
                        </button>
                      )
                    ) : (
                      <a href={`/api/connectors/${c.provider}/start?practice=${s.practiceId}&purpose=watch`} className="text-xs font-semibold text-teal-700 underline">
                        Connect
                      </a>
                    )}
                  </div>
                ))}
              </div>
              {s.isClinical && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.watch && (
                    <button disabled={pending} onClick={() => run(() => syncNow(s.practiceId))} className="rounded-full bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                      Sync now
                    </button>
                  )}
                  {s.sandboxPhotos && (
                    <button disabled={pending} onClick={() => run(() => simulatePhotoDrop(s.practiceId))} className="rounded-full border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 disabled:opacity-50">
                      Simulate a photo arriving
                    </button>
                  )}
                </div>
              )}
            </section>

            {msg && <p className={`mt-4 rounded-xl px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{msg.message}</p>}

            <nav className="mt-6 grid grid-cols-2 gap-2">
              {links.map(([icon, label, href]) => (
                <Link key={href} href={href} className="flex items-center gap-2 rounded-2xl border border-stone-200 px-3 py-3 text-sm font-medium text-stone-800 hover:border-stone-400 hover:bg-stone-50">
                  <span aria-hidden>{icon}</span>
                  {label}
                </Link>
              ))}
            </nav>
            <form action="/auth/signout" method="post" className="mt-8">
              <button className="text-sm text-stone-500 underline">Sign out</button>
            </form>
          </aside>
        </div>
      )}
    </>
  );
}
