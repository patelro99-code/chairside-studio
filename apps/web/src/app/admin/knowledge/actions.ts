"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { detectSourceType, MIME_BY_SOURCE } from "@chairside/rag";
import { KB_DOCUMENT_UPLOADED } from "@/inngest/client";
import { dispatch } from "@/lib/jobs";
import "@/lib/kb/jobs";
import { requireSuperAdmin } from "@/lib/auth";
import { EVIDENCE_LEVELS } from "@/lib/kb/constants";
import { KB_BUCKET } from "@/lib/kb/pipeline";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_BYTES = 50 * 1024 * 1024;


type Result<T> = { ok: true; data: T } | { ok: false; error: string };

function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "_");
  return cleaned.slice(-120) || "upload";
}

// ---------------------------------------------------------------------------
// 1. Ask for a one-time signed upload URL (the browser uploads directly to Storage)
// ---------------------------------------------------------------------------

const requestSchema = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function requestUpload(
  input: z.infer<typeof requestSchema>,
): Promise<Result<{ path: string; token: string; contentType: string }>> {
  await requireSuperAdmin();
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Files must be under 50 MB." };

  let sourceType;
  try {
    sourceType = detectSourceType(parsed.data.filename);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .schema("kb")
    .from("documents")
    .select("title")
    .eq("sha256", parsed.data.sha256)
    .maybeSingle();
  if (existing) return { ok: false, error: `This exact file is already in the knowledge base as "${existing.title}".` };

  const path = `${randomUUID()}/${safeFileName(parsed.data.filename)}`;
  const { data, error } = await admin.storage.from(KB_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: `Could not prepare the upload: ${error?.message}` };

  return { ok: true, data: { path: data.path, token: data.token, contentType: MIME_BY_SOURCE[sourceType] } };
}

// ---------------------------------------------------------------------------
// 2. After the upload: record the document and start ingestion
// ---------------------------------------------------------------------------

const registerSchema = z.object({
  path: z.string().regex(/^[0-9a-f-]{36}\/[\w.\-]{1,120}$/),
  filename: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  title: z.string().trim().min(2).max(300),
  topic: z.string().trim().max(120).optional().transform((v) => v || null),
  evidenceLevel: z.enum(EVIDENCE_LEVELS).nullable(),
  referencesText: z.string().trim().max(10_000).optional().transform((v) => v || null),
});

export async function registerDocument(input: z.input<typeof registerSchema>): Promise<Result<{ id: string }>> {
  const user = await requireSuperAdmin();
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the title and other fields." };
  const d = parsed.data;

  const sourceType = detectSourceType(d.filename);
  const admin = createAdminClient();

  // Confirm the object really landed in the bucket with the declared size.
  const [folder, name] = d.path.split("/");
  const { data: listing, error: listError } = await admin.storage.from(KB_BUCKET).list(folder);
  const stored = listing?.find((o) => o.name === name);
  if (listError || !stored) return { ok: false, error: "The upload did not complete. Please try again." };
  const storedSize = Number((stored.metadata as { size?: number } | null)?.size ?? d.size);
  if (storedSize !== d.size) return { ok: false, error: "The uploaded file size does not match. Please try again." };

  const { data: doc, error } = await admin
    .schema("kb")
    .from("documents")
    .insert({
      title: d.title,
      source_type: sourceType,
      original_filename: d.filename,
      mime_type: MIME_BY_SOURCE[sourceType],
      storage_path: d.path,
      byte_size: d.size,
      sha256: d.sha256,
      topic: d.topic,
      evidence_level: d.evidenceLevel,
      references_text: d.referencesText,
      uploaded_by: user.id,
    })
    .select("id")
    .single();

  if (error || !doc) {
    await admin.storage.from(KB_BUCKET).remove([d.path]);
    return { ok: false, error: `Could not save the document: ${error?.message}` };
  }

  try {
    await dispatch(KB_DOCUMENT_UPLOADED, { documentId: doc.id });
  } catch {
    await admin
      .schema("kb")
      .from("documents")
      .update({ error: "Saved, but the ingestion queue is not reachable. Start Inngest, then press Re-process." })
      .eq("id", doc.id);
  }

  revalidatePath("/admin/knowledge");
  return { ok: true, data: { id: doc.id } };
}

// ---------------------------------------------------------------------------
// Re-process and delete
// ---------------------------------------------------------------------------

const idSchema = z.uuid();

export async function reprocessDocument(formData: FormData): Promise<void> {
  await requireSuperAdmin();
  const id = idSchema.parse(formData.get("id"));
  const admin = createAdminClient();
  await admin.schema("kb").from("documents").update({ status: "uploaded", error: null }).eq("id", id);
  await dispatch(KB_DOCUMENT_UPLOADED, { documentId: id });
  revalidatePath("/admin/knowledge");
}

export async function deleteDocument(formData: FormData): Promise<void> {
  await requireSuperAdmin();
  const id = idSchema.parse(formData.get("id"));
  const admin = createAdminClient();
  const { data: doc } = await admin.schema("kb").from("documents").select("storage_path").eq("id", id).single();
  if (doc) await admin.storage.from(KB_BUCKET).remove([doc.storage_path]);
  await admin.schema("kb").from("documents").delete().eq("id", id); // chunks cascade
  revalidatePath("/admin/knowledge");
}
