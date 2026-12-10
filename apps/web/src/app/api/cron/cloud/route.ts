import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { pollAll } from "@/lib/ingest";
import { renewDueChannels } from "@/lib/push";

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
  const poll = await pollAll();
  const push = await renewDueChannels();
  return NextResponse.json({ poll, push });
}
