import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";

/** Master Console queue for practice "request an edit" notes (Sprint 8 · Phase 5). Founder-only callers. */

export const EDIT_STATUSES = ["open", "in_progress", "done", "declined"] as const;
export type EditStatus = (typeof EDIT_STATUSES)[number];

export interface QueueRow {
  id: string;
  practiceId: string;
  practiceName: string;
  kitId: string | null;
  kitTitle: string | null;
  itemId: string | null;
  note: string;
  status: EditStatus;
  response: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export async function listEditRequests(filter: "active" | "resolved" = "active"): Promise<QueueRow[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("edit_requests")
    .select("id, practice_id, kit_id, item_id, note, status, response, created_at, resolved_at, practices(name), campaign_kits(title)")
    .in("status", filter === "active" ? ["open", "in_progress"] : ["done", "declined"])
    .order("created_at", { ascending: filter === "active" })
    .limit(200);
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
  return (data ?? []).map((r) => ({
    id: r.id as string,
    practiceId: r.practice_id as string,
    practiceName: one(r.practices as unknown as { name: string } | null)?.name ?? "—",
    kitId: (r.kit_id as string | null) ?? null,
    kitTitle: one(r.campaign_kits as unknown as { title: string } | null)?.title ?? null,
    itemId: (r.item_id as string | null) ?? null,
    note: r.note as string,
    status: r.status as EditStatus,
    response: (r.response as string | null) ?? null,
    createdAt: r.created_at as string,
    resolvedAt: (r.resolved_at as string | null) ?? null,
  }));
}

const updateSchema = z.object({ id: z.string().uuid(), status: z.enum(EDIT_STATUSES), response: z.string().trim().max(1000).optional() });

/** Respond and/or move a request along. Declining needs a reason the practice will see. */
export async function updateEditRequest(input: { id: string; status: string; response?: string }, founderId: string): Promise<{ ok: boolean; message: string }> {
  const p = updateSchema.safeParse(input);
  if (!p.success) return { ok: false, message: "Check the status and reply." };
  if (p.data.status === "declined" && !p.data.response) return { ok: false, message: "Tell the practice why it was declined." };
  const resolved = p.data.status === "done" || p.data.status === "declined";
  const { error, data } = await createAdminClient()
    .from("edit_requests")
    .update({ status: p.data.status, ...(p.data.response !== undefined ? { response: p.data.response || null } : {}), resolved_by: resolved ? founderId : null })
    .eq("id", p.data.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, message: "Couldn't update that request." };
  return { ok: true, message: resolved ? "Resolved." : "Updated." };
}

/** Open requests per practice, for the console overview. */
export function openCounts(rows: Array<{ practiceId: string; status: EditStatus }>): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.status === "open" || r.status === "in_progress") m.set(r.practiceId, (m.get(r.practiceId) ?? 0) + 1);
  return m;
}
