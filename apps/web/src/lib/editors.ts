import "server-only";
import {
  CANVA_API,
  canvaDesignBody,
  canvaTokenRequest,
  canvaUploadHeaders,
  editorAvailability,
  parseImageDataUrl,
  type Aesthetic,
  type ContentBody,
  type ContentFormat,
  type EditorAvailability,
  type EditorKey,
} from "@chairside/content";
import { ITEM_COLUMNS, runCompliance, type ContentItemRow } from "@/lib/content/context";
import { followPicture, markEdited } from "@/lib/content/draft-text";
import { framePng, frameSvgs } from "@/lib/content/output";
import { createAdminClient } from "@/lib/supabase/admin";
import { openToken, sealToken } from "@/lib/vault";

export class EditorError extends Error {}

export function editorsFor(pro: boolean): Record<EditorKey, EditorAvailability> {
  return editorAvailability(pro, process.env);
}

const tokenCtx = (practiceId: string, userId: string) => `canva:${practiceId}:${userId}`;

async function loadItem(practiceId: string, itemId: string): Promise<ContentItemRow> {
  const { data } = await createAdminClient().from("content_items").select(ITEM_COLUMNS).eq("id", itemId).eq("practice_id", practiceId).single();
  if (!data) throw new EditorError("Design not found.");
  return data as ContentItemRow;
}

// ---------------------------------------------------------------------------
// Canva
// ---------------------------------------------------------------------------

interface CanvaTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

export async function saveCanvaTokens(practiceId: string, userId: string, raw: { access_token: string; refresh_token?: string; expires_in?: number }) {
  const t: CanvaTokens = { accessToken: raw.access_token, refreshToken: raw.refresh_token, expiresAt: raw.expires_in ? Date.now() + (raw.expires_in - 60) * 1000 : undefined };
  await createAdminClient()
    .from("editor_connections")
    .upsert({ practice_id: practiceId, user_id: userId, provider: "canva", token_ciphertext: sealToken(JSON.stringify(t), tokenCtx(practiceId, userId)) }, { onConflict: "practice_id,user_id,provider" });
}

async function canvaToken(practiceId: string, userId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("editor_connections").select("token_ciphertext").eq("practice_id", practiceId).eq("user_id", userId).eq("provider", "canva").maybeSingle();
  if (!data?.token_ciphertext) return null;
  const t = JSON.parse(openToken(data.token_ciphertext, tokenCtx(practiceId, userId))) as CanvaTokens;
  if (!t.expiresAt || t.expiresAt > Date.now() || !t.refreshToken) return t.accessToken;
  const res = await fetch(`${CANVA_API}/oauth/token`, canvaTokenRequest({ clientId: process.env.CANVA_CLIENT_ID!, clientSecret: process.env.CANVA_CLIENT_SECRET!, refreshToken: t.refreshToken }));
  if (!res.ok) return null;
  const fresh = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  await saveCanvaTokens(practiceId, userId, { ...fresh, refresh_token: fresh.refresh_token ?? t.refreshToken });
  return fresh.access_token;
}

async function canva<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${CANVA_API}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers as Record<string, string>) } });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new EditorError(`Canva: ${body.message ?? res.status}`);
  return body;
}

async function pollJob<T extends { job: { status: string } }>(token: string, path: string, tries = 20): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const r = await canva<T>(token, path);
    if (r.job.status === "success") return r;
    if (r.job.status === "failed") throw new EditorError("Canva couldn't finish that job.");
    await new Promise((res) => setTimeout(res, 800 + i * 200));
  }
  throw new EditorError("Canva is taking a while. Try again in a minute.");
}

/** Uploads the rendered design to Canva and returns its edit URL. null = needs connecting first. */
export async function openInCanva(practiceId: string, itemId: string, userId: string): Promise<string | null> {
  const token = await canvaToken(practiceId, userId);
  if (!token) return null;
  const item = await loadItem(practiceId, itemId);
  // Sending a design to another company's editor is an export, so it needs approval like any download.
  const { exportBlock } = await import("@/lib/signoff");
  const blocked = await exportBlock(practiceId, itemId);
  if (blocked) throw new EditorError(blocked.startsWith("Approve") ? "Approve this design first. Canva is outside Arc." : blocked);
  const [svg] = await frameSvgs(item, null);
  const png = await framePng(svg);
  const upload = await fetch(`${CANVA_API}/asset-uploads`, { method: "POST", headers: canvaUploadHeaders(token, item.topic), body: new Uint8Array(png) });
  if (!upload.ok) throw new EditorError(`Canva upload failed (${upload.status}).`);
  const job = (await upload.json()) as { job: { id: string } };
  const done = await pollJob<{ job: { status: string; asset?: { id: string } } }>(token, `/asset-uploads/${job.job.id}`);
  const design = await canva<{ design: { id: string; urls: { edit_url: string } } }>(token, "/designs", {
    method: "POST",
    body: JSON.stringify(canvaDesignBody({ assetId: done.job.asset!.id, title: item.topic, format: item.format as never, paper: item.paper_size as never })),
  });
  await createAdminClient().from("content_item_edits").insert({ practice_id: practiceId, item_id: itemId, provider: "canva", external_design_id: design.design.id, edit_url: design.design.urls.edit_url, created_by: userId });
  return design.design.urls.edit_url;
}

/** Exports the latest Canva design for this item as PNG(s) and makes them the asset. */
export async function bringBackFromCanva(practiceId: string, itemId: string, userId: string): Promise<number> {
  const token = await canvaToken(practiceId, userId);
  if (!token) throw new EditorError("Reconnect Canva first.");
  const db = createAdminClient();
  const { data: edit } = await db.from("content_item_edits").select("id, external_design_id").eq("item_id", itemId).eq("provider", "canva").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!edit?.external_design_id) throw new EditorError("Open this design in Canva first.");
  const exp = await canva<{ job: { id: string } }>(token, "/exports", { method: "POST", body: JSON.stringify({ design_id: edit.external_design_id, format: { type: "png" } }) });
  const done = await pollJob<{ job: { status: string; urls?: string[] } }>(token, `/exports/${exp.job.id}`);
  const images: Buffer[] = [];
  for (const url of (done.job.urls ?? []).slice(0, 10)) {
    if (!url.startsWith("https://")) continue;
    const r = await fetch(url);
    if (r.ok) images.push(Buffer.from(await r.arrayBuffer()));
  }
  if (!images.length) throw new EditorError("Canva returned no pages.");
  await storeEdited(practiceId, itemId, "canva", images.map((b) => ({ bytes: b, contentType: "image/png" as const })));
  await db.from("content_item_edits").update({ status: "imported", imported_at: new Date().toISOString() }).eq("id", edit.id);
  return images.length;
}

// ---------------------------------------------------------------------------
// Adobe Express (browser SDK hands back data URLs)
// ---------------------------------------------------------------------------

export async function importFromAdobe(practiceId: string, itemId: string, userId: string, dataUrls: string[]): Promise<number> {
  const images = dataUrls.slice(0, 10).map((d) => parseImageDataUrl(d)).filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (!images.length) throw new EditorError("Adobe Express didn't return an image.");
  await storeEdited(practiceId, itemId, "adobe_express", images);
  await createAdminClient().from("content_item_edits").insert({ practice_id: practiceId, item_id: itemId, provider: "adobe_express", status: "imported", imported_at: new Date().toISOString(), created_by: userId });
  return images.length;
}

async function storeEdited(practiceId: string, itemId: string, via: "canva" | "adobe_express", images: Array<{ bytes: Buffer; contentType: "image/png" | "image/jpeg" }>) {
  const db = createAdminClient();
  const stamp = Date.now();
  const paths: string[] = [];
  for (const [i, img] of images.entries()) {
    const path = `${practiceId}/edited/${itemId}/${stamp}-${i + 1}.${img.contentType === "image/png" ? "png" : "jpg"}`;
    const { error } = await db.storage.from("published-media").upload(path, img.bytes, { contentType: img.contentType, upsert: true });
    if (error) throw new EditorError(error.message);
    paths.push(path);
  }
  // Edited externally: approval resets and a clinician must confirm disclosures are still visible.
  await db
    .from("content_items")
    .update({ edited_export_paths: paths, edited_via: via, edited_disclosure_confirmed: false, status: "draft", approved_at: null, approved_by: null })
    .eq("id", itemId)
    .eq("practice_id", practiceId);
}

export async function revertEdits(practiceId: string, itemId: string): Promise<void> {
  await createAdminClient().from("content_items").update({ edited_export_paths: [], edited_via: null, edited_disclosure_confirmed: false, status: "draft", approved_at: null, approved_by: null }).eq("id", itemId).eq("practice_id", practiceId);
}

export async function readEditedFrame(item: Pick<ContentItemRow, "edited_export_paths">, index: number): Promise<{ bytes: Buffer; contentType: string } | null> {
  const path = item.edited_export_paths?.[index] ?? (index === 0 ? null : null);
  if (!path) return null;
  const { data } = await createAdminClient().storage.from("published-media").download(path);
  return data ? { bytes: Buffer.from(await data.arrayBuffer()), contentType: path.endsWith(".png") ? "image/png" : "image/jpeg" } : null;
}

// ---------------------------------------------------------------------------
// Built-in Studio editor (every plan)
// ---------------------------------------------------------------------------

export interface QuickEdit {
  title: string;
  frames: Array<{ heading: string; body: string }>;
  callToAction: string;
  aesthetic: Aesthetic | null;
  accent: string | null;
  showPhoto: boolean;
}

export async function saveQuickEdit(practiceId: string, itemId: string, e: QuickEdit, userId: string | null = null): Promise<boolean> {
  const item = await loadItem(practiceId, itemId);
  // Only a 6-digit hex colour is a valid override (the database refuses anything else).
  e = { ...e, accent: e.accent && /^#[0-9a-f]{6}$/i.test(e.accent.trim()) ? e.accent.trim().toUpperCase() : null };
  let body: ContentBody = structuredClone(item.body);
  body.title = e.title.slice(0, 120) || body.title;
  body.callToAction = e.callToAction.slice(0, 160);
  body.frames = body.frames.map((f, i) => ({
    ...f,
    heading: (e.frames[i]?.heading ?? f.heading).slice(0, 90),
    body: (e.frames[i]?.body ?? f.body).slice(0, 220),
    imageAssetId: e.showPhoto ? f.imageAssetId : null,
  }));
  if (body.frames[0] && e.frames[0]) body.hook = body.frames[0].heading;
  body = followPicture(item.format as ContentFormat, item.body, body);
  const media = e.showPhoto ? item.media_asset_ids : [];
  const compliance = await runCompliance({ ...item, body, media_asset_ids: media });
  await createAdminClient()
    .from("content_items")
    .update({
      body: markEdited(item.body, body, userId),
      media_asset_ids: media,
      aesthetic: e.aesthetic,
      override_theme: Boolean(e.accent),
      theme_override: e.accent ? { ...(item.theme_override ?? {}), color_primary: e.accent } : item.theme_override,
      theme_override_by: userId,
      compliance,
      compliance_passed: compliance.passed,
      status: "draft",
      approved_at: null,
      approved_by: null,
    })
    .eq("id", itemId);
  return compliance.passed;
}
