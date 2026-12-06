"use client";

import { useState } from "react";

/** Shows an action's message and, in sandbox mode, a copyable one-time link. */
export function ActionResult({ state }: { state: { ok: boolean; message: string | null; link?: string | null } }) {
  const [copied, setCopied] = useState(false);
  if (!state.message) return null;
  return (
    <div
      role="status"
      className={`rounded-md border p-3 text-sm ${state.ok ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-900"}`}
    >
      <p>{state.message}</p>
      {state.link && (
        <div className="mt-2 flex gap-2">
          <input readOnly value={state.link} className="flex-1 rounded border border-stone-300 bg-white px-2 py-1 font-mono text-xs" />
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(state.link!);
              setCopied(true);
            }}
            className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {state.link && <p className="mt-1 text-xs opacity-75">This link signs them in once. Share it privately.</p>}
    </div>
  );
}
