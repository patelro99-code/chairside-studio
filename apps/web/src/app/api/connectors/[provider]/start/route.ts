import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { isProvider, source } from "@/lib/media/connections";
import { requirePracticeRole } from "@/lib/practice";

export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const practiceId = req.nextUrl.searchParams.get("practice") ?? "";
  if (!isProvider(provider)) return new NextResponse("Unknown provider", { status: 404 });
  await requirePracticeRole(practiceId, ["owner", "clinician"]);

  const nonce = randomBytes(24).toString("base64url");
  const purpose = req.nextUrl.searchParams.get("purpose") === "watch" ? "watch" : "import";
  const state = `${nonce}.${practiceId}.${purpose}`;
  (await cookies()).set(`oauth_${provider}`, state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: `/api/connectors/${provider}`,
    maxAge: 600,
  });
  const redirectUri = `${appUrl()}/api/connectors/${provider}/callback`;
  return NextResponse.redirect(source(provider).source.authorizeUrl({ state, redirectUri }));
}
