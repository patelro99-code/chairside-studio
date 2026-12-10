"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth";
import { browseFolders, CloudError, mapFolder, removeMapping, revokeConnection, setMappingEnabled } from "@/lib/cloud";
import { createAdminClient } from "@/lib/supabase/admin";

export interface Result {
  ok: boolean;
  message: string;
}

const id = z.uuid();
const fail = (err: unknown): Result => ({ ok: false, message: err instanceof CloudError || err instanceof Error ? err.message : "Something went wrong." });

export async function browse(connectionId: string, parentId: string | null): Promise<{ ok: boolean; message?: string; folders: Array<{ id: string; name: string }> }> {
  await requireSuperAdmin();
  try {
    const folders = await browseFolders(id.parse(connectionId), parentId ? z.string().min(1).max(500).parse(parentId) : null);
    return { ok: true, folders: folders.slice(0, 200) };
  } catch (err) {
    return { ...fail(err), folders: [] };
  }
}

const mapSchema = z.object({
  connectionId: id,
  practiceId: id,
  folderId: z.string().min(1).max(500),
  folderName: z.string().min(1).max(300),
  purpose: z.enum(["clinical_cases", "team_lifestyle", "mixed"]),
});

export async function map(input: z.input<typeof mapSchema>): Promise<Result> {
  const admin = await requireSuperAdmin();
  const p = mapSchema.safeParse(input);
  if (!p.success) return { ok: false, message: "Choose a folder and a practice." };
  try {
    await mapFolder({ ...p.data, mappedBy: admin.id });
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/admin/storage");
  const { data } = await createAdminClient().from("practices").select("name").eq("id", p.data.practiceId).single();
  return { ok: true, message: `Mapped ${p.data.folderName} to ${data?.name ?? "the practice"}. New photos there will flow in automatically.` };
}

export async function toggleMapping(mappingId: string, enabled: boolean): Promise<Result> {
  await requireSuperAdmin();
  try {
    await setMappingEnabled(id.parse(mappingId), enabled);
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/admin/storage");
  return { ok: true, message: enabled ? "Resumed." : "Paused." };
}

export async function unmap(mappingId: string): Promise<Result> {
  await requireSuperAdmin();
  await removeMapping(id.parse(mappingId));
  revalidatePath("/admin/storage");
  return { ok: true, message: "Folder unmapped. Photos already imported stay put." };
}

export async function disconnect(connectionId: string): Promise<Result> {
  await requireSuperAdmin();
  await revokeConnection(id.parse(connectionId));
  revalidatePath("/admin/storage");
  return { ok: true, message: "Disconnected. Its folders are paused." };
}
