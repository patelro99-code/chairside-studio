"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Health } from "@/lib/cloud-health";
import { browse, disconnect, map, toggleMapping, unmap } from "./actions";

export interface ConnectionView {
  id: string;
  owner: string;
  ownerKind: "practice" | "founder";
  practiceId: string | null;
  provider: string;
  account: string;
  live: boolean;
  status: string;
  error: string | null;
  folders: number;
}

export interface MappingView {
  id: string;
  practice: string;
  folder: string;
  purpose: "clinical_cases" | "team_lifestyle" | "mixed";
  source: string;
  enabled: boolean;
  health: Health;
  lastSynced: string;
  files: number;
  error: string | null;
}

const DOT: Record<Health, string> = { green: "bg-emerald-500", amber: "bg-amber-500", red: "bg-rose-500", pending: "bg-stone-300", paused: "bg-stone-300" };
const HEALTH_LABEL: Record<Health, string> = { green: "Healthy", amber: "Delayed", red: "Needs attention", pending: "Waiting for first sync", paused: "Paused" };
const PURPOSE: Record<MappingView["purpose"], string> = { clinical_cases: "Clinical cases", team_lifestyle: "Team & lifestyle", mixed: "Mixed" };

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r);
      if (r.ok) router.refresh();
    });
  return { pending, msg, run };
}

export function MappingRow({ m }: { m: MappingView }) {
  const { pending, msg, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-4 last:border-0">
      <span className="flex w-40 items-center gap-2 text-sm" title={m.error ?? undefined}>
        <span className={`h-2 w-2 rounded-full ${DOT[m.health]}`} />
        {HEALTH_LABEL[m.health]}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{m.practice}</p>
        <p className="truncate text-xs text-stone-500">
          {m.folder} · {PURPOSE[m.purpose]} · {m.source}
        </p>
        {m.error && <p className="mt-1 text-xs text-rose-700">{m.error}</p>}
        {msg && !msg.ok && <p className="mt-1 text-xs text-rose-700">{msg.message}</p>}
      </div>
      <span className="w-28 text-xs text-stone-500">Synced {m.lastSynced}</span>
      <span className="w-20 text-xs text-stone-500">{m.files} files</span>
      <div className="flex gap-1">
        <button disabled={pending} onClick={() => run(() => toggleMapping(m.id, !m.enabled))} className="rounded-full px-3 py-1.5 text-xs text-stone-600 hover:bg-stone-100">
          {m.enabled ? "Pause" : "Resume"}
        </button>
        <button
          disabled={pending}
          onClick={() => confirm(`Unmap ${m.folder} from ${m.practice}?`) && run(() => unmap(m.id))}
          className="rounded-full px-3 py-1.5 text-xs text-stone-500 hover:bg-stone-100"
        >
          Unmap
        </button>
      </div>
    </div>
  );
}

export function ConnectionRow({ c }: { c: ConnectionView }) {
  const { pending, msg, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-5 py-4 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {c.provider} <span className="font-normal text-stone-500">· {c.account}</span>
        </p>
        <p className="text-xs text-stone-500">
          {c.ownerKind === "founder" ? "Founder account" : `Owned by ${c.owner}`} · {c.folders} folder{c.folders === 1 ? "" : "s"} mapped
          {!c.live && " · sandbox"}
        </p>
        {(c.error || c.status === "needs_reconnect") && <p className="mt-1 text-xs text-rose-700">{c.error ?? "Needs reconnecting."}</p>}
        {msg && !msg.ok && <p className="mt-1 text-xs text-rose-700">{msg.message}</p>}
      </div>
      {c.ownerKind === "founder" && (
        <button disabled={pending} onClick={() => confirm("Disconnect this account? Its folders will be paused.") && run(() => disconnect(c.id))} className="rounded-full px-3 py-1.5 text-xs text-stone-500 hover:bg-stone-100">
          Disconnect
        </button>
      )}
    </div>
  );
}

export function MapFolder({ connections, practices }: { connections: ConnectionView[]; practices: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const usable = connections.filter((c) => c.status === "active");
  const [connId, setConnId] = useState(usable[0]?.id ?? "");
  const conn = usable.find((c) => c.id === connId) ?? null;
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([]);
  const [folders, setFolders] = useState<Array<{ id: string; name: string }> | null>(null);
  const [practiceId, setPracticeId] = useState("");
  const [purpose, setPurpose] = useState<MappingView["purpose"]>("clinical_cases");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const target = conn?.ownerKind === "practice" ? conn.practiceId : practiceId;
  const here = trail.at(-1) ?? null;

  const open = (next: Array<{ id: string; name: string }>) =>
    start(async () => {
      const r = await browse(connId, next.at(-1)?.id ?? null);
      if (!r.ok) return setMsg({ ok: false, message: r.message ?? "Couldn't list folders." });
      setTrail(next);
      setFolders(r.folders);
      setMsg(null);
    });

  if (!usable.length) return <p className="mt-3 rounded-3xl bg-white px-5 py-6 text-sm text-stone-500 ring-1 ring-line">Connect a cloud account first.</p>;

  return (
    <div className="mt-3 space-y-4 rounded-3xl bg-white p-5 ring-1 ring-line">
      <div className="flex flex-wrap gap-3">
        <select
          value={connId}
          onChange={(e) => {
            setConnId(e.target.value);
            setTrail([]);
            setFolders(null);
          }}
          className="h-10 px-3 text-sm"
          aria-label="Cloud account"
        >
          {usable.map((c) => (
            <option key={c.id} value={c.id}>
              {c.provider} · {c.account} ({c.ownerKind === "founder" ? "founder" : c.owner})
            </option>
          ))}
        </select>
        <button disabled={pending} onClick={() => open([])} className="h-10 rounded-full px-4 text-sm ring-1 ring-line hover:ring-stone-300">
          {folders ? "Back to top" : "Browse folders"}
        </button>
      </div>

      {folders && (
        <div>
          <p className="text-xs text-stone-500">
            {trail.length ? (
              <>
                <button className="underline" onClick={() => open(trail.slice(0, -1))}>
                  ← Up
                </button>{" "}
                · {here?.name}
              </>
            ) : (
              "Top level"
            )}
          </p>
          <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto rounded-2xl ring-1 ring-line">
            {folders.length ? (
              folders.map((f) => (
                <li key={f.id}>
                  <button disabled={pending} onClick={() => open([...trail, f])} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-stone-50">
                    <span className="truncate">📁 {f.name}</span>
                    <span className="text-xs text-stone-400">open</span>
                  </button>
                </li>
              ))
            ) : (
              <li className="px-4 py-3 text-sm text-stone-500">No subfolders.</li>
            )}
          </ul>
        </div>
      )}

      {here && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <p className="min-w-0 flex-1 truncate text-sm">
            Map <strong>{here.name}</strong> to
          </p>
          {conn?.ownerKind === "practice" ? (
            <span className="text-sm">{conn.owner}</span>
          ) : (
            <select value={practiceId} onChange={(e) => setPracticeId(e.target.value)} className="h-10 px-3 text-sm" aria-label="Practice">
              <option value="">Choose a practice…</option>
              {practices.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <select value={purpose} onChange={(e) => setPurpose(e.target.value as MappingView["purpose"])} className="h-10 px-3 text-sm" aria-label="What's in this folder">
            <option value="clinical_cases">Clinical cases</option>
            <option value="team_lifestyle">Team &amp; lifestyle</option>
            <option value="mixed">Mixed</option>
          </select>
          <button
            disabled={pending || !target}
            onClick={() =>
              start(async () => {
                const r = await map({ connectionId: connId, practiceId: target!, folderId: here.id, folderName: here.name, purpose });
                setMsg(r);
                if (r.ok) {
                  setTrail([]);
                  setFolders(null);
                  router.refresh();
                }
              })
            }
            className="h-10 rounded-full bg-ink px-5 text-sm font-medium text-white disabled:opacity-40"
          >
            Map folder
          </button>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.message}</p>}
    </div>
  );
}
