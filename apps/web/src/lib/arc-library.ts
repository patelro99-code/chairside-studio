import "server-only";
import { acceptableLibraryImage, aiImagePrompt, type Category, imageEntitlements, type ImageEntitlements, LIBRARY_QUERIES } from "@chairside/content";
import { ingestImage } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Arc's own photography for generic adverts, so a practice can post without uploading anything.
 *
 * - Library (every plan): free-licence photos from Pexels, live with PEXELS_API_KEY.
 * - AI images (Studio Pro and pilots): on-brand illustrations via Vercel AI Gateway, live only when
 *   AI_IMAGES_ENABLED=1 (it costs money per image), with a monthly allowance.
 *
 * Imported images are stored once per practice as `illustrative` media: never patients, never results,
 * never before/after (the database refuses to file them into a case).
 */

export const libraryConfigured = () => Boolean(process.env.PEXELS_API_KEY?.trim());
export const aiImagesConfigured = () => process.env.AI_IMAGES_ENABLED === "1";
const AI_MODEL = () => process.env.AI_IMAGE_MODEL?.trim() || "google/imagen-4.0-fast-generate-001";

export async function entitlementsFor(practiceId: string): Promise<ImageEntitlements & { aiUsed: number }> {
  const db = createAdminClient();
  const [{ data: bill }, used] = await Promise.all([
    db.schema("billing").from("practice_billing").select("plan, state").eq("practice_id", practiceId).maybeSingle(),
    aiUsedThisMonth(practiceId),
  ]);
  const plan = "studio_pro" as const; // free app: every practice gets every feature (monthly cost caps still apply)
  const paying = ["conversion_required", "paid_active", "past_due"].includes((bill?.state as string | undefined) ?? "");
  return { ...imageEntitlements(plan, !paying), aiUsed: used };
}

async function aiUsedThisMonth(practiceId: string): Promise<number> {
  const now = new Date();
  const londonMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 60 * 60 * 1000); // allow for BST
  const { count } = await createAdminClient()
    .from("media_assets")
    .select("id", { count: "exact", head: true })
    .eq("practice_id", practiceId)
    .eq("source", "ai_generated")
    .gte("created_at", londonMonthStart.toISOString());
  return count ?? 0;
}

interface PexelsPhoto {
  id: number;
  alt: string;
  photographer: string;
  url: string;
  src: { large2x: string; portrait: string };
}

/** Existing library images for a category (already imported for this practice). */
export async function illustrativeFor(practiceId: string, category: Category, limit = 6): Promise<string[]> {
  const { data } = await createAdminClient()
    .from("media_assets")
    .select("id")
    .eq("practice_id", practiceId)
    .eq("illustrative", true)
    .eq("status", "ready")
    .contains("tags", [category])
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((r) => r.id as string);
}

/**
 * Ensures a practice has some illustrative images for a category, importing from the library (and, where
 * the plan allows, generating with AI). Returns asset ids. Never throws: no image is better than no post.
 */
export async function ensureIllustrative(p: { practiceId: string; userId: string | null; category: Category; want?: number; brand?: { primary: string; accent: string } }): Promise<string[]> {
  const want = p.want ?? 2;
  const have = await illustrativeFor(p.practiceId, p.category, want);
  if (have.length >= want) return have;
  const out = [...have];
  try {
    if (libraryConfigured()) out.push(...(await importFromLibrary(p.practiceId, p.userId, p.category, want - out.length)));
  } catch {
    /* library unavailable: fall through */
  }
  if (out.length < want) {
    const ent = await entitlementsFor(p.practiceId);
    if (ent.ai && aiImagesConfigured() && ent.aiUsed < ent.aiPerMonth) {
      try {
        out.push(...(await generateAiImages(p.practiceId, p.userId, p.category, Math.min(want - out.length, ent.aiPerMonth - ent.aiUsed), p.brand)));
      } catch {
        /* model unavailable */
      }
    }
  }
  return out;
}

export async function importFromLibrary(practiceId: string, userId: string | null, category: Category, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (const query of LIBRARY_QUERIES[category]) {
    if (ids.length >= count) break;
    const res = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=8&orientation=portrait`, {
      headers: { authorization: process.env.PEXELS_API_KEY! },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Library ${res.status}`);
    const { photos } = (await res.json()) as { photos: PexelsPhoto[] };
    for (const ph of photos.filter((x) => acceptableLibraryImage(x.alt))) {
      if (ids.length >= count) break;
      const img = await fetch(ph.src.large2x, { signal: AbortSignal.timeout(15_000) });
      if (!img.ok) continue;
      const id = await storeIllustrative({
        practiceId,
        userId,
        bytes: new Uint8Array(await img.arrayBuffer()),
        source: "arc_library",
        category,
        title: ph.alt.slice(0, 120),
        ref: `pexels:${ph.id}`,
        licence: { provider: "Pexels", licence: "Pexels License (free commercial use)", url: ph.url, photographer: ph.photographer },
      });
      if (id) ids.push(id);
    }
  }
  return ids;
}

export async function generateAiImages(practiceId: string, userId: string | null, category: Category, count: number, brand = { primary: "#17201E", accent: "#F2A7A0" }): Promise<string[]> {
  const { generateImage } = await import("ai");
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const variant = Date.now() + i;
    const { image } = await generateImage({ model: AI_MODEL(), prompt: aiImagePrompt(category, variant, brand), aspectRatio: "3:4", abortSignal: AbortSignal.timeout(60_000) });
    const id = await storeIllustrative({
      practiceId,
      userId,
      bytes: image.uint8Array,
      source: "ai_generated",
      category,
      title: `Illustration: ${category}`,
      ref: `ai:${variant}`,
      licence: { provider: "Arc AI", model: AI_MODEL(), licence: "Generated for this practice", label: "AI-generated illustration" },
    });
    if (id) ids.push(id);
  }
  return ids;
}

async function storeIllustrative(p: { practiceId: string; userId: string | null; bytes: Uint8Array; source: "arc_library" | "ai_generated"; category: Category; title: string; ref: string; licence: Record<string, string> }): Promise<string | null> {
  const { assetId } = await ingestImage({
    practiceId: p.practiceId,
    userId: p.userId ?? "",
    bytes: p.bytes,
    source: p.source,
    kind: "other",
    title: p.title,
    sourceRef: p.ref,
    illustrative: { tags: [p.category, "illustrative"], licence: p.licence },
  });
  return assetId;
}

/** Library images never need patient consent or clinical sign-off. */
export async function illustrativeIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await createAdminClient().from("media_assets").select("id").in("id", ids).eq("illustrative", true);
  return new Set((data ?? []).map((r) => r.id as string));
}
