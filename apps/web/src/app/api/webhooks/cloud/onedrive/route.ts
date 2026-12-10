import { NextResponse, type NextRequest } from "next/server";
import { parseGraphNotifications, verifyChannelSecret } from "@chairside/media";
import { JOB_EVENTS } from "@/lib/ingest";
import { dispatch } from "@/lib/jobs";
import { connectionForGraphSubscription, recordNotification, webhookServerSecret } from "@/lib/push";
import { readCappedText } from "@/lib/webhook-body";

/** Microsoft Graph change notifications for OneDrive. */
export async function POST(req: NextRequest) {
  // Subscription validation handshake: echo the token as plain text within 10 s.
  const validation = req.nextUrl.searchParams.get("validationToken");
  if (validation !== null) {
    if (validation.length > 2000) return new NextResponse("Bad token", { status: 400 });
    return new NextResponse(validation, { headers: { "content-type": "text/plain", "x-content-type-options": "nosniff" } });
  }
  const secret = webhookServerSecret();
  const raw = await readCappedText(req);
  if (raw === null) return new NextResponse("Too large", { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad body", { status: 400 });
  }
  const verified = new Set<string>();
  let rejected = 0;
  for (const n of parseGraphNotifications(body)) {
    const conn = await connectionForGraphSubscription(n.subscriptionId);
    if (!conn) continue;
    if (!secret || !verifyChannelSecret(secret, conn.channelId, n.clientState)) {
      rejected++;
      continue;
    }
    verified.add(conn.id);
  }
  if (rejected && !verified.size) return new NextResponse("Invalid client state", { status: 401 });
  await recordNotification([...verified]);
  for (const id of verified) await dispatch(JOB_EVENTS.connectionChanged, { connectionId: id });
  return new NextResponse(null, { status: 202 });
}
