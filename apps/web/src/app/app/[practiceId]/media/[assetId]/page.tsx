import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { confirmAnonymised, deleteAsset, relabelAsset } from "../actions";
import { ConfirmButton, Editor } from "./editor";

export const dynamic = "force-dynamic";

export default async function AssetPage({ params }: { params: Promise<{ practiceId: string; assetId: string }> }) {
  const { practiceId, assetId } = await params;
  const { role } = await requirePractice(practiceId);
  const clinical = role === "owner" || role === "clinician" || role === "super_admin";
  const supabase = await createClient();
  const { data: a } = await supabase
    .from("media_assets")
    .select("id, title, kind, tags, bucket, status, anonymisation_status, anonymised_at, metadata_removed, edit_recipe, edited_path, face_check, width, height, source, created_at")
    .eq("id", assetId)
    .eq("practice_id", practiceId)
    .maybeSingle();
  if (!a) notFound();

  const removed = a.metadata_removed as Record<string, boolean>;
  const removedList = Object.entries(removed).filter(([, v]) => v).map(([k]) => k.toUpperCase());
  const face = a.face_check as { provider: string; faces: number | null; boxes: { x: number; y: number; w: number; h: number }[] } | null;
  const base = `/app/${practiceId}/media/file/${a.id}`;

  return (
    <div className="space-y-6">
      <Link href={`/app/${practiceId}/media`} className="text-sm text-stone-500 hover:text-brand">
        ← Clinical photos
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{a.title ?? "Untitled photo"}</h1>
          <p className="mt-1 text-sm text-stone-600">
            {a.bucket === "clinical-vault" ? "Clinical Vault (encrypted, identifiable)" : "Standard"} · source {a.source} · metadata removed:{" "}
            {removedList.length ? removedList.join(", ") : "none present"}
          </p>
        </div>
        {clinical && a.bucket === "clinical-media" && (
          <div className="text-right">
            {a.anonymisation_status === "confirmed" ? (
              <p className="rounded bg-green-100 px-3 py-1 text-sm text-green-900">
                Anonymised · confirmed {a.anonymised_at ? new Date(a.anonymised_at).toLocaleDateString("en-GB") : ""}
              </p>
            ) : (
              <ConfirmButton action={confirmAnonymised.bind(null, practiceId, a.id)} disabled={!a.edited_path} faces={face?.faces ?? null} />
            )}
          </div>
        )}
      </div>

      {clinical && a.status === "ready" ? (
        <Editor
          practiceId={practiceId}
          assetId={a.id}
          originalSrc={`${base}/original`}
          editedSrc={a.edited_path ? `${base}/edited?v=${encodeURIComponent(a.edited_path)}` : null}
          initialRecipe={(a.edit_recipe ?? {}) as never}
          faceBoxes={face?.boxes ?? []}
          faceProvider={face?.provider ?? null}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${base}/edited`} alt={a.title ?? "Clinical photo"} className="max-h-[70vh] rounded-lg border border-stone-200" />
      )}

      {clinical && (
        <div className="grid gap-6 md:grid-cols-2">
          <form action={relabelAsset.bind(null, practiceId, a.id)} className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
            <h2 className="font-semibold">Label</h2>
            <input name="title" defaultValue={a.title ?? ""} placeholder="e.g. UR1 implant crown, 6 months" className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm" />
            <select name="kind" defaultValue={a.kind} className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm">
              {["intraoral", "smile", "extraoral", "radiograph", "other"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <input name="tags" defaultValue={(a.tags ?? []).join(", ")} placeholder="tags, comma separated (implant, before, after)" className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm" />
            <p className="text-xs text-stone-500">Don&apos;t put patient names, dates of birth or record numbers in labels.</p>
            <button className="rounded-md border border-stone-300 px-3 py-2 text-sm">Save label</button>
          </form>
          <form action={deleteAsset.bind(null, practiceId, a.id)} className="space-y-3 rounded-lg border border-red-200 bg-white p-4">
            <h2 className="font-semibold text-red-800">Delete</h2>
            <p className="text-sm text-stone-600">Removes the photo and all edited copies from storage. This can&apos;t be undone.</p>
            <button className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-800">Delete photo</button>
          </form>
        </div>
      )}
    </div>
  );
}
