import { requireSuperAdmin } from "@/lib/auth";
import { searchKnowledgeBase, type KbMatch } from "@/lib/kb/pipeline";

export const dynamic = "force-dynamic";

function describeLocation(loc: Record<string, unknown>): string {
  if (typeof loc.page === "number") return `page ${loc.page}`;
  if (Array.isArray(loc.pages)) return `pages ${loc.pages[0]}–${loc.pages[1]}`;
  if (typeof loc.slide === "number") return `slide ${loc.slide}`;
  if (Array.isArray(loc.slides)) return `slides ${loc.slides[0]}–${loc.slides[1]}`;
  if (typeof loc.section === "string") return loc.section;
  return "";
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireSuperAdmin();
  const { q } = await searchParams;
  const query = (q ?? "").trim().slice(0, 500);

  let results: KbMatch[] = [];
  let error: string | null = null;
  if (query) {
    try {
      results = await searchKnowledgeBase(query, { matchCount: 8, minSimilarity: 0.1 });
    } catch (err) {
      error = (err as Error).message;
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Test retrieval</h1>
        <p className="mt-1 text-sm text-stone-600">
          Ask a patient-style question to see which passages the generator would draw on. Only you can see this page.
        </p>
      </div>

      <form className="flex gap-3">
        <input
          name="q"
          defaultValue={query}
          placeholder="e.g. How long does an implant take to heal?"
          className="flex-1 rounded-md border border-stone-300 bg-white px-3 py-2"
        />
        <button className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Search</button>
      </form>

      {error && <p className="text-sm text-red-700">{error}</p>}
      {query && !error && results.length === 0 && (
        <p className="text-sm text-stone-600">No passages matched. The generator would decline to answer this topic.</p>
      )}

      <ol className="space-y-4">
        {results.map((r) => (
          <li key={r.chunk_id} className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="flex items-baseline justify-between gap-4 text-sm">
              <span className="font-medium">
                {r.document_title}
                <span className="font-normal text-stone-500">
                  {" "}
                  · {describeLocation(r.location)}
                  {r.heading ? ` · ${r.heading}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-stone-500">similarity {r.similarity.toFixed(3)}</span>
            </div>
            <p className="mt-2 whitespace-pre-line text-sm text-stone-800">{r.content}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
