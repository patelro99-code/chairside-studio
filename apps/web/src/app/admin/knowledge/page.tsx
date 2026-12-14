import { requireSuperAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteDocument, reprocessDocument } from "./actions";
import { UploadForm } from "./upload-form";

export const dynamic = "force-dynamic";
// Sandbox mode runs ingestion inside the server action after it responds.
export const maxDuration = 300;

interface DocRow {
  id: string;
  title: string;
  source_type: string;
  original_filename: string;
  byte_size: number;
  topic: string | null;
  evidence_level: string | null;
  status: "uploaded" | "processing" | "ready" | "failed";
  error: string | null;
  page_count: number | null;
  chunk_count: number;
  embedded_count: number;
  embedding_model: string | null;
  created_at: string;
}

const STATUS_STYLE: Record<DocRow["status"], string> = {
  uploaded: "bg-parchment text-ink/80",
  processing: "bg-parchment text-gold-deep",
  ready: "bg-ok-soft text-ok",
  failed: "bg-bad-soft text-bad",
};

export default async function KnowledgePage() {
  await requireSuperAdmin();
  const { data, error } = await createAdminClient()
    .schema("kb")
    .from("documents")
    .select(
      "id, title, source_type, original_filename, byte_size, topic, evidence_level, status, error, page_count, chunk_count, embedded_count, embedding_model, created_at",
    )
    .order("created_at", { ascending: false });

  const docs = (data ?? []) as DocRow[];
  const processing = docs.some((d) => d.status === "processing" || d.status === "uploaded");

  return (
    <div className="space-y-8">
      <div>
        <h1>Knowledge base</h1>
        <p className="mt-1 text-sm text-slate">
          Your private evidence library. Every caption, script and leaflet is generated from these passages.
        </p>
      </div>

      <UploadForm />

      {error && <p className="text-sm text-bad">Could not load documents: {error.message}</p>}

      <section>
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">Documents ({docs.length})</h2>
          {processing && (
            <a href="/admin/knowledge" className="text-sm text-gold-deep underline">
              Refresh status
            </a>
          )}
        </div>
        <table className="mt-3 w-full overflow-hidden rounded-xl border border-line bg-enamel text-sm">
          <thead className="bg-parchment text-left text-slate">
            <tr>
              <th className="px-4 py-2 font-medium">Document</th>
              <th className="px-4 py-2 font-medium">Topic</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Chunks</th>
              <th className="px-4 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate/80">
                  Nothing uploaded yet.
                </td>
              </tr>
            )}
            {docs.map((d) => (
              <tr key={d.id} className="border-t border-line align-top">
                <td className="px-4 py-3">
                  <div className="font-medium">{d.title}</div>
                  <div className="text-xs text-slate/80">
                    {d.original_filename} · {(d.byte_size / 1024 / 1024).toFixed(1)} MB
                    {d.page_count ? ` · ${d.page_count} ${d.source_type === "pptx" ? "slides" : "pages"}` : ""}
                    {d.embedding_model ? ` · ${d.embedding_model}` : ""}
                  </div>
                  {d.error && <div className="mt-1 text-xs text-bad">{d.error}</div>}
                </td>
                <td className="px-4 py-3">{d.topic ?? "—"}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2.5 py-[3px] text-[11px] font-semibold ${STATUS_STYLE[d.status]}`}>{d.status}</span>
                </td>
                <td className="px-4 py-3">
                  {d.embedded_count}/{d.chunk_count}
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    <form action={reprocessDocument}>
                      <input type="hidden" name="id" value={d.id} />
                      <button className="rounded border border-line px-2 py-1 text-xs hover:bg-parchment">
                        Re-process
                      </button>
                    </form>
                    <form action={deleteDocument}>
                      <input type="hidden" name="id" value={d.id} />
                      <button className="rounded border border-bad/25 px-2 py-1 text-xs text-bad hover:bg-bad-soft">
                        Delete
                      </button>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
