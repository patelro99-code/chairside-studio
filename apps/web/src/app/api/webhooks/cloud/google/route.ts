import { NextResponse, type NextRequest } from "next/server";
import { GOOGLE_CHANGE_STATES, parseGoogleHeaders, verifyChannelSecret } from "@chairside/media";
import { JOB_EVENTS } from "@/lib/ingest";
import { dispatch } from "@/lib/jobs";
import { connectionForChannel, recordNotification, webhookServerSecret } from "@/lib/push";

/** Google Drive changes.watch notifications. Everything arrives in headers; the token is ours. */
export async function POST(req: NextRequest) {
  const n = parseGoogleHeaders(req.headers);
  if (!n) return new NextResponse("Bad notification", { status: 400 });
  const secret = webhookServerSecret();
  if (!secret || !verifyChannelSecret(secret, n.channelId, n.token)) return new NextResponse("Invalid channel token", { status: 401 });
  const conn = await connectionForChannel(n.channelId);
  // Unknown (already replaced) channel: acknowledge so Google stops retrying; it expires on its own.
  if (!conn || conn.provider !== "google_drive") return new NextResponse(null, { status: 200 });
  if (GOOGLE_CHANGE_STATES.has(n.resourceState)) {
    await recordNotification([conn.id]);
    await dispatch(JOB_EVENTS.connectionChanged, { connectionId: conn.id });
  }
  return new NextResponse(null, { status: 200 });
}
