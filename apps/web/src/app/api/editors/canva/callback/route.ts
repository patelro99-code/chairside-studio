import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { CANVA_API, canvaTokenRequest } from "@chairside/content";
import { appUrl } from "@/lib/app-url";
import { saveCanvaTokens } from "@/lib/editors";
import { requirePracticeRole } from "@/lib/practice";

export async function GET(req: NextRequest) {
  const jar = await cookies();
  const raw = jar.get("canva_oauth")?.value;
  jar.delete({ name: "canva_oauth", path: "/api/editors/canva" });
  const saved = raw ? (JSON.parse(raw) as { state: string; verifier: string; practiceId: string; itemId: string | null }) : null;
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const code = req.nextUrl.searchParams.get("code");
  if (!saved || !code || saved.state.length !== state.length || !timingSafeEqual(Buffer.from(saved.state), Buffer.from(state))) {
    return new NextResponse("This Canva sign-in has expired. Please try again.", { status: 400 });
  }
  const { userId } = await requirePracticeRole(saved.practiceId, ["owner", "clinician", "marketing"]);
  const res = await fetch(
    `${CANVA_API}/oauth/token`,
    canvaTokenRequest({ clientId: process.env.CANVA_CLIENT_ID!, clientSecret: process.env.CANVA_CLIENT_SECRET!, code, verifier: saved.verifier, redirectUri: `${appUrl()}/api/editors/canva/callback` }),
  );
  if (!res.ok) return NextResponse.redirect(`${appUrl()}/studio/${saved.practiceId}?canva=error`);
  await saveCanvaTokens(saved.practiceId, userId, await res.json());
  return NextResponse.redirect(`${appUrl()}/studio/${saved.practiceId}?canva=connected${saved.itemId ? `&edit=${saved.itemId}` : ""}`);
}
