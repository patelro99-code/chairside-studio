import { notFound } from "next/navigation";
import Link from "next/link";
import { allowanceFor, providers } from "@/lib/ai-media";
import { loadEditable } from "@/lib/photo-edits";
import { requirePractice } from "@/lib/practice";
import { PhotoEditor } from "./photo-editor";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit photo · Arc" };

export default async function EditPhotoPage({ params }: { params: Promise<{ practiceId: string; assetId: string }> }) {
  const { practiceId, assetId } = await params;
  await requirePractice(practiceId);
  const asset = await loadEditable(practiceId, assetId);
  if (!asset) notFound();
  if (!asset.restylable) {
    return (
      <main className="mx-auto max-w-3xl px-5 pb-24 pt-10 sm:px-8">
        <h1 className="font-display text-4xl font-semibold">Clinical photo</h1>
        <p className="mt-4 text-lg text-stone-600">
          Clinical and before/after photos can be cropped, rotated, flipped and masked, but never filtered, retouched or edited with AI. A retouched result would be misleading under GDC and ASA rules.
        </p>
        <Link href={`/app/${practiceId}/media/${assetId}`} className="mt-8 inline-flex rounded-full bg-ink px-6 py-3 font-medium text-white">
          Crop or rotate this photo
        </Link>
      </main>
    );
  }
  const [allowance, p] = await Promise.all([allowanceFor(practiceId), Promise.resolve(providers())]);
  return (
    <PhotoEditor
      practiceId={practiceId}
      asset={asset}
      baseSrc={`/app/${practiceId}/media/file/${assetId}/base`}
      originalSrc={`/app/${practiceId}/media/file/${assetId}/edited`}
      ai={{
        edit: { on: p.imageAi, ...allowance.image_edit },
        video: { on: p.runway, ...allowance.video_gen },
      }}
    />
  );
}
