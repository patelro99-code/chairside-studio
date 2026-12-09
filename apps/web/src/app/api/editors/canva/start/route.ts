import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { canvaAuthorizeUrl, pkcePair } from "@chairside/content";
import { appUrl } from "@/lib/app-url";
import { workspaceFlags } from "@/lib/billing";
import { requirePracticeRole } from "@/lib/practice";

/** Connect Canva (Studio Pro). PKCE verifier + state live in an httpOnly cookie scoped to this flow. */
export async function GET(req: NextRequest) {
  const practiceId = req.nextUrl.searchParams.get("practice") ?? "";
  const itemId = req.nextUrl.searchParams.get("item") ?? "";
  await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  if (!(await workspaceFlags(practiceId)).pro) return new NextResponse("Canva editing is part of Studio Pro.", { status: 403 });
  if (!process.env.CANVA_CLIENT_ID) return NextResponse.redirect(`${appUrl()}/studio/${practiceId}`);
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("canva_oauth", JSON.stringify({ state, verifier, practiceId, itemId: /^[0-9a-f-]{36}$/.test(itemId) ? itemId : null }), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/editors/canva",
    maxAge: 600,
  });
  return NextResponse.redirect(canvaAuthorizeUrl({ clientId: process.env.CANVA_CLIENT_ID, redirectUri: `${appUrl()}/api/editors/canva/callback`, state, challenge }));
}
