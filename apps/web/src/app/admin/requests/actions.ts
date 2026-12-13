"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/auth";
import { updateEditRequest } from "@/lib/edit-requests";

export async function respondToRequest(input: { id: string; status: string; response?: string }): Promise<{ ok: boolean; message: string }> {
  const admin = await requireSuperAdmin();
  const r = await updateEditRequest(input, admin.id);
  revalidatePath("/admin/requests");
  return r;
}
