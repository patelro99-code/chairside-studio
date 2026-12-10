import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { requireSuperAdmin } from "@/lib/auth";
import { registerPracticeConnection, saveFounderConnection } from "@/lib/cloud";
import { isProvider, saveConnection, source } from "@/lib/media/connections";
import { requirePracticeRole } from "@/lib/practice";

export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isProvider(provider)) return new NextResponse("Unknown provider", { status: 404 });

  const jar = await cookies();
  const expected = jar.get(`oauth_${provider}`)?.value ?? "";
  jar.delete({ name: `oauth_${provider}`, path: `/api/connectors/${provider}` });
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const code = req.nextUrl.searchParams.get("code");
  const ok = expected.length > 0 && expected.length === state.length && timingSafeEqual(Buffer.from(expected), Buffer.from(state));
  if (!ok || !code) return new NextResponse("This sign-in link has expired. Please try connecting again.", { status: 400 });

  const [, practiceId, purpose] = state.split(".");
  const { source: src, live } = source(provider);
  const redirectUri = `${appUrl()}/api/connectors/${provider}/callback`;

  if (purpose === "founder") {
    const admin = await requireSuperAdmin();
    try {
      await saveFounderConnection(admin.id, provider, await src.exchangeCode(code, redirectUri), live);
    } catch (err) {
      console.error("founder connector callback", provider, (err as Error).message);
      return NextResponse.redirect(`${appUrl()}/admin/storage?error=${provider}`);
    }
    return NextResponse.redirect(`${appUrl()}/admin/storage?connected=${provider}`);
  }

  const { userId } = await requirePracticeRole(practiceId, ["owner", "clinician"]);
  try {
    const tokens = await src.exchangeCode(code, redirectUri);
    await saveConnection(practiceId, userId, provider, tokens, live);
    // Practice-owned cloud account: now visible to the founder for folder mapping.
    await registerPracticeConnection(practiceId, userId, provider);
  } catch (err) {
    console.error("connector callback", provider, (err as Error).message);
    return NextResponse.redirect(`${appUrl()}/app/${practiceId}/media?connect_error=${provider}`);
  }
  return NextResponse.redirect(purpose === "import" ? `${appUrl()}/app/${practiceId}/media/import/${provider}` : `${appUrl()}/studio/${practiceId}?connected=${provider}`);
}
