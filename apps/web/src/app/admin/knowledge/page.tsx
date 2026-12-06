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
  uploaded: "bg-stone-100 text-stone-700",
  processing: "bg-blue-100 text-blue-800",
  ready: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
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
        <h1 className="text-2xl font-semibold">Knowledge base</h1>
        <p className="mt-1 text-sm text-stone-600">
          Your private evidence library. Every caption, script and leaflet is generated from these passages.
        </p>
      </div>

      <UploadForm />

      {error && <p className="text-sm text-red-700">Could not load documents: {error.message}</p>}

      <section>
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">Documents ({docs.length})</h2>
          {processing && (
            <a href="/admin/knowledge" className="text-sm text-brand underline">
              Refresh status
            </a>
          )}
        </div>
        <table className="mt-3 w-full overflow-hidden rounded-lg border border-stone-200 bg-white text-sm">
          <thead className="bg-stone-100 text-left text-stone-600">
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
                <td colSpan={5} className="px-4 py-6 text-center text-stone-500">
                  Nothing uploaded yet.
                </td>
              </tr>
            )}
            {docs.map((d) => (
              <tr key={d.id} className="border-t border-stone-100 align-top">
                <td className="px-4 py-3">
                  <div className="font-medium">{d.title}</div>
                  <div className="text-xs text-stone-500">
                    {d.original_filename} · {(d.byte_size / 1024 / 1024).toFixed(1)} MB
                    {d.page_count ? ` · ${d.page_count} ${d.source_type === "pptx" ? "slides" : "pages"}` : ""}
                    {d.embedding_model ? ` · ${d.embedding_model}` : ""}
                  </div>
                  {d.error && <div className="mt-1 text-xs text-red-700">{d.error}</div>}
                </td>
                <td className="px-4 py-3">{d.topic ?? "—"}</td>
                <td className="px-4 py-3">
                  <span className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLE[d.status]}`}>{d.status}</span>
                </td>
                <td className="px-4 py-3">
                  {d.embedded_count}/{d.chunk_count}
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    <form action={reprocessDocument}>
                      <input type="hidden" name="id" value={d.id} />
                      <button className="rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-100">
                        Re-process
                      </button>
                    </form>
                    <form action={deleteDocument}>
                      <input type="hidden" name="id" value={d.id} />
                      <button className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50">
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
