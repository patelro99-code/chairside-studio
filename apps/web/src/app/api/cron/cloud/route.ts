import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { pollAll } from "@/lib/ingest";
import { recordHeartbeat, withHeartbeat } from "@/lib/ops";
import { renewDueChannels } from "@/lib/push";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * Safety net when the job runner isn't configured: a daily Vercel cron (see vercel.json) polls every
 * mapped folder, retries due jobs and renews push channels. With Inngest these run every 5 minutes / hourly.
 * Vercel sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return new NextResponse("Unauthorised", { status: 401 });
  // Each step reports its own heartbeat; one failing doesn't stop the other.
  const poll = await withHeartbeat("cloud_poll", () => pollAll()).catch((e: Error) => ({ error: e.message }));
  const push = await withHeartbeat("channel_renewal", () => renewDueChannels()).catch((e: Error) => ({ error: e.message }));
  const retention = await withHeartbeat("enquiry_retention", async () => {
    const { data, error } = await createAdminClient().rpc("sweep_enquiry_retention");
    if (error) throw new Error(error.message);
    return { erased: data as number };
  }).catch((e: Error) => ({ error: e.message }));
  // Trials and pilots that have run out. Access already stops on time; this writes it in the billing log.
  const due = await createAdminClient().schema("billing").rpc("expire_due");
  const billing = due.error ? { error: due.error.message } : { ended: due.data as number };
  const failed = "error" in billing || "error" in poll || "error" in push || "error" in retention;
  await recordHeartbeat("daily_cron", !failed, failed ? "One or more steps failed" : { at: new Date().toISOString() });
  return NextResponse.json({ poll, push, retention, billing }, { status: failed ? 500 : 200 });
}
