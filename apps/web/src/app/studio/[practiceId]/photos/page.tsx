import Link from "next/link";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { PhotoDrop } from "./photo-drop";

export const dynamic = "force-dynamic";
export const metadata = { title: "Photos · Arc" };

const CLINICAL = new Set(["intraoral", "extraoral", "smile", "radiograph"]);

export default async function PhotosPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase
    .from("media_assets")
    .select("id, title, kind, clinical_lock, illustrative, created_at")
    .eq("practice_id", practiceId)
    .eq("bucket", "clinical-media")
    .eq("status", "ready")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(120);
  const rows = data ?? [];
  const groups = [
    { title: "Team, practice and library", hint: "Edit freely: crop, filters, light and AI tools.", rows: rows.filter((r) => !r.clinical_lock && !CLINICAL.has(r.kind as string)) },
    { title: "Clinical", hint: "Crop, rotate and flip only. Results are never retouched.", rows: rows.filter((r) => r.clinical_lock || CLINICAL.has(r.kind as string)) },
  ];
  return (
    <main className="mx-auto max-w-6xl px-5 pb-24 pt-8 sm:px-8">
      <h1 className="font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">Photos</h1>
      <p className="mt-3 max-w-2xl text-lg text-slate">Edit any photo Arc uses in your designs. Your originals are always kept, so you can go back at any time.</p>
      <PhotoDrop practiceId={practiceId} canUpload={role !== "marketing"} />
      {!rows.length && (
        <p className="mt-10 max-w-md text-slate">
          No photos yet. Drag some in above, or connect a photo folder in{" "}
          <Link href={`/studio/${practiceId}?settings=1`} className="font-medium text-gold-deep underline underline-offset-4">
            Settings
          </Link>
          .
        </p>
      )}
      {groups.map(
        (g) =>
          g.rows.length > 0 && (
            <section key={g.title} className="mt-12">
              <h2 className="font-display text-[1.9rem] font-normal">{g.title}</h2>
              <p className="mt-1 text-sm text-slate">{g.hint}</p>
              <ul className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {g.rows.map((r) => (
                  <li key={r.id as string}>
                    <Link href={`/studio/${practiceId}/photos/${r.id}`} className="group block">
                      <span className="block overflow-hidden rounded-2xl bg-enamel ring-1 ring-line group-hover:ring-ink/30">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/app/${practiceId}/media/file/${r.id}/thumb`} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                      </span>
                      <span className="mt-2 block truncate text-sm">{(r.title as string | null) ?? "Photo"}</span>
                      {r.illustrative && <span className="text-xs text-slate/80">Arc library</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </main>
  );
}
