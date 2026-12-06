import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { processDuePosts, refreshLinkedPlatforms } from "@/lib/social";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Ayrshare webhooks (register: https://<app>/api/webhooks/ayrshare?token=AYRSHARE_WEBHOOK_SECRET).
 * We don't trust the payload's claims: we only use it as a nudge to re-check
 * status from Ayrshare's API.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.AYRSHARE_WEBHOOK_SECRET ?? "";
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!secret || token.length !== secret.length || !timingSafeEqual(Buffer.from(token), Buffer.from(secret))) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { action?: string; refId?: string; profileKey?: string };
  if (body.action === "social") {
    // Account linked/unlinked: refresh every practice using Ayrshare (small N during pilot).
    const { data } = await createAdminClient().from("practice_social").select("practice_id, practices(name)").eq("provider", "ayrshare");
    for (const r of data ?? []) await refreshLinkedPlatforms(r.practice_id, (r.practices as unknown as { name: string }).name).catch(() => null);
  } else {
    await processDuePosts();
  }
  return NextResponse.json({ ok: true });
}
