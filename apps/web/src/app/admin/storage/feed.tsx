"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { feed, retryJob, type FeedRow } from "./actions";
import { FEED_STEPS as STEPS, formatBytes, stepIndex } from "@/lib/storage-format";

const STEP_LABEL: Record<string, string> = { new: "Arrived", cleaned: "Cleaned", classified: "Classified", paired: "Grouped", done: "Done" };
const ENHANCE: Record<string, string> = { done: "polished", skipped_locked: "framed only (locked)", not_needed: "not polished (identifiable)", failed: "polish failed", queued: "polish queued" };
const CASE: Record<string, string> = { collecting: "case collecting", needs_consent: "awaiting consent", ready: "ready", generating: "generating", generated: "generated", archived: "archived" };
const DEFERRED: Record<string, string> = { video_pipeline: "Video: waiting for the video pipeline", paused: "Practice paused", cap_reached: "Weekly cap reached" };
const FILTERS = [
  ["all", "All"],
  ["active", "In progress"],
  ["failed", "Failed"],
  ["deferred", "Waiting"],
  ["consent", "Needs consent"],
  ["done", "Done"],
] as const;

function Steps({ row }: { row: FeedRow }) {
  const at = stepIndex(row.status);
  return (
    <div className="flex items-center gap-1" aria-label={row.status}>
      {STEPS.map((s, i) => (
        <span
          key={s}
          title={STEP_LABEL[s]}
          className={`h-1.5 w-6 rounded-full ${row.status === "failed" ? (i === 0 ? "bg-rose-500" : "bg-stone-200") : i <= at ? (row.status === "done" ? "bg-emerald-500" : "bg-ink") : "bg-stone-200"}`}
        />
      ))}
    </div>
  );
}

export function IngestionFeed({ practices }: { practices: Array<{ id: string; name: string }> }) {
  const [rows, setRows] = useState<FeedRow[] | null>(null);
  const [status, setStatus] = useState<(typeof FILTERS)[number][0]>("all");
  const [practiceId, setPracticeId] = useState<string>("");
  const [live, setLive] = useState(true);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  const load = useCallback(() => feed({ status, practiceId: practiceId || null }).then(setRows), [status, practiceId]);

  useEffect(() => {
    void load();
    if (!live) return;
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 4000);
    return () => clearInterval(t);
  }, [load, live]);

  return (
    <div className="mt-3 overflow-hidden rounded-3xl bg-white ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
        {FILTERS.map(([k, label]) => (
          <button key={k} onClick={() => setStatus(k)} className={`rounded-full px-3 py-1 text-xs ${status === k ? "bg-ink text-white" : "text-stone-600 hover:bg-stone-100"}`}>
            {label}
          </button>
        ))}
        <select value={practiceId} onChange={(e) => setPracticeId(e.target.value)} className="ml-auto h-8 px-2 text-xs" aria-label="Practice">
          <option value="">All practices</option>
          {practices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-stone-500">
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} className="accent-ink" />
          Live
        </label>
      </div>
      {rows === null ? (
        <p className="px-5 py-6 text-sm text-stone-400">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-stone-500">Nothing here yet. Files appear the moment a mapped folder changes.</p>
      ) : (
        <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3 text-sm">
              <span className="w-16 shrink-0 text-xs tabular-nums text-stone-400">{new Date(r.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  <span className="font-medium">{r.mediaType === "video" ? "Video" : "Photo"}</span>
                  <span className="text-stone-400"> · #{r.ref}</span>
                  <span className="text-stone-500">
                    {" "}
                    → {r.practice}
                    {r.folder ? ` · ${r.folder}` : ""}
                  </span>
                </p>
                <p className="truncate text-xs text-stone-400">
                  via {r.trigger.replace("_", " ")} · {r.capture === "unknown" ? "camera unknown" : r.capture === "dslr" ? "DSLR" : "mobile"} · {formatBytes(r.sizeBytes)}
                  {r.hint ? ` · ${r.hint}` : ""}
                  {r.attempts ? ` · retry ${r.attempts}` : ""}
                </p>
                {(r.caseType || r.caseStatus) && (
                  <p className="truncate text-xs text-stone-500">
                    {r.caseType && r.caseType !== "unclassified" ? r.caseType.replace("_", " ") : "unclassified (treated as clinical)"}
                    {r.stage && r.stage !== "other" ? ` · ${r.stage}` : ""}
                    {r.classifiedBy ? ` · by ${r.classifiedBy}${r.confidence !== null ? ` ${Math.round(r.confidence * 100)}%` : ""}` : ""}
                    {ENHANCE[r.enhancement] && r.status === "done" ? ` · ${ENHANCE[r.enhancement]}` : ""}
                    {r.caseStatus ? <span className={r.caseStatus === "needs_consent" ? "text-amber-700" : ""}> · {CASE[r.caseStatus] ?? r.caseStatus}</span> : null}
                  </p>
                )}
                {r.error && <p className="text-xs text-rose-700">{r.error}</p>}
                {r.deferred && <p className="text-xs text-amber-700">{DEFERRED[r.deferred] ?? r.deferred}</p>}
                {msg[r.id] && <p className="text-xs text-stone-500">{msg[r.id]}</p>}
              </div>
              <Steps row={r} />
              <span className={`w-20 text-right text-xs ${r.status === "failed" ? "text-rose-700" : r.status === "done" ? "text-emerald-700" : "text-stone-500"}`}>
                {r.status === "failed" ? "Failed" : STEP_LABEL[r.status]}
              </span>
              {r.status === "failed" && (
                <button
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const x = await retryJob(r.id);
                      setMsg((m) => ({ ...m, [r.id]: x.message }));
                      await load();
                    })
                  }
                  className="rounded-full px-3 py-1 text-xs ring-1 ring-line hover:ring-stone-300"
                >
                  Retry
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
