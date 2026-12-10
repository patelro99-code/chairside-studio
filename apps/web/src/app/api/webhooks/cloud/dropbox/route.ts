import { NextResponse, type NextRequest } from "next/server";
import { dropboxChangedAccounts, verifyDropboxSignature } from "@chairside/media";
import { JOB_EVENTS } from "@/lib/ingest";
import { dispatch } from "@/lib/jobs";
import { connectionsForDropboxAccounts, recordNotification } from "@/lib/push";
import { readCappedText } from "@/lib/webhook-body";

/**
 * Dropbox app webhook. Set this URL once in the Dropbox App Console:
 *   https://<app>/api/webhooks/cloud/dropbox
 * GET is the verification handshake; POST bodies are signed with the app secret.
 */
export async function GET(req: NextRequest) {
  const challenge = req.nextUrl.searchParams.get("challenge") ?? "";
  if (!/^[\w-]{1,200}$/.test(challenge)) return new NextResponse("Bad challenge", { status: 400 });
  return new NextResponse(challenge, { headers: { "content-type": "text/plain", "x-content-type-options": "nosniff" } });
}

export async function POST(req: NextRequest) {
  const secret = process.env.DROPBOX_CLIENT_SECRET?.trim() ?? "";
  const raw = await readCappedText(req);
  if (raw === null) return new NextResponse("Too large", { status: 413 });
  if (!verifyDropboxSignature(secret, raw, req.headers.get("x-dropbox-signature"))) return new NextResponse("Invalid signature", { status: 401 });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad body", { status: 400 });
  }
  const ids = await connectionsForDropboxAccounts(dropboxChangedAccounts(body));
  await recordNotification(ids);
  for (const id of ids) await dispatch(JOB_EVENTS.connectionChanged, { connectionId: id });
  // Respond fast; Dropbox retries slow or failing endpoints.
  return NextResponse.json({ ok: true });
}
