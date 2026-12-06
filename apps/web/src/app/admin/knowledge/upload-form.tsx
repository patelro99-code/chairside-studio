"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import type { EvidenceLevel } from "@/lib/kb/constants";
import { registerDocument, requestUpload } from "./actions";

const ACCEPT = ".pdf,.pptx,.docx,.txt,.md";
const EVIDENCE_OPTIONS: { value: string; label: string }[] = [
  { value: "lecture", label: "Lecture / seminar" },
  { value: "systematic_review", label: "Systematic review" },
  { value: "rct", label: "Randomised controlled trial" },
  { value: "cohort", label: "Cohort study" },
  { value: "case_series", label: "Case series" },
  { value: "guideline", label: "Clinical guideline" },
  { value: "expert_opinion", label: "Expert opinion" },
  { value: "clinical_notes", label: "Clinical notes" },
];

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

type Status = { kind: "idle" } | { kind: "busy"; message: string } | { kind: "error"; message: string } | { kind: "done" };

export function UploadForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setStatus({ kind: "error", message: "Choose a file first." });
      return;
    }
    if (!/\.(pdf|pptx|docx|txt|md)$/i.test(file.name)) {
      setStatus({ kind: "error", message: "Upload PDF, PPTX, DOCX, TXT or MD." });
      return;
    }

    try {
      setStatus({ kind: "busy", message: "Fingerprinting file…" });
      const sha256 = await sha256Hex(file);

      setStatus({ kind: "busy", message: "Preparing secure upload…" });
      const ticket = await requestUpload({ filename: file.name, size: file.size, sha256 });
      if (!ticket.ok) throw new Error(ticket.error);

      setStatus({ kind: "busy", message: "Uploading…" });
      const supabase = createBrowserSupabase();
      const { error: uploadError } = await supabase.storage
        .from("kb-source")
        .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, { contentType: ticket.data.contentType });
      if (uploadError) throw new Error(uploadError.message);

      setStatus({ kind: "busy", message: "Starting ingestion…" });
      const evidence = String(form.get("evidenceLevel") ?? "");
      const saved = await registerDocument({
        path: ticket.data.path,
        filename: file.name,
        size: file.size,
        sha256,
        title: String(form.get("title") ?? ""),
        topic: String(form.get("topic") ?? ""),
        evidenceLevel: evidence ? (evidence as EvidenceLevel) : null,
        referencesText: String(form.get("referencesText") ?? ""),
      });
      if (!saved.ok) throw new Error(saved.error);

      formRef.current?.reset();
      setStatus({ kind: "done" });
      router.refresh();
    } catch (err) {
      setStatus({ kind: "error", message: (err as Error).message });
    }
  }

  const busy = status.kind === "busy";

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4 rounded-lg border border-stone-200 bg-white p-5">
      <h2 className="font-semibold">Upload evidence</h2>
      <p className="text-sm text-stone-600">
        PDF, PowerPoint (.pptx), Word (.docx), or notes (.txt, .md) up to 50 MB. Files stay private: practices never see
        or download them, only generated text that cites the document title.
      </p>

      <input name="file" type="file" accept={ACCEPT} required className="block w-full text-sm" />

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">Title</span>
          <input
            name="title"
            required
            minLength={2}
            maxLength={300}
            placeholder="e.g. Implant–abutment connections seminar"
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Topic</span>
          <input
            name="topic"
            maxLength={120}
            placeholder="e.g. implants"
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Evidence type</span>
          <select name="evidenceLevel" defaultValue="lecture" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
            <option value="">Not specified</option>
            {EVIDENCE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="text-sm font-medium">Key references (optional)</span>
          <textarea
            name="referencesText"
            rows={3}
            maxLength={10_000}
            placeholder="One per line, e.g. PMID or full citation"
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
          />
        </label>
      </div>

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {busy ? status.message : "Upload and index"}
        </button>
        {status.kind === "error" && (
          <p role="alert" className="text-sm text-red-700">
            {status.message}
          </p>
        )}
        {status.kind === "done" && <p className="text-sm text-green-700">Uploaded. Indexing has started.</p>}
      </div>
    </form>
  );
}
