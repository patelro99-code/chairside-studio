import { createHash, randomBytes } from "node:crypto";
import { FORMATS, isEmailFormat, type ContentFormat } from "./formats";

/**
 * External design editors (Studio Pro). Canva via the Connect REST API
 * (OAuth 2.0 + PKCE, asset upload → design → export). Adobe Express via its
 * client-side Embed SDK. Everyone gets the built-in Studio editor.
 */

export type EditorKey = "studio" | "canva" | "adobe_express";
export type EditorAvailability = "live" | "sandbox" | "locked";

export const CANVA_API = "https://api.canva.com/rest/v1";
export const CANVA_SCOPES = ["asset:read", "asset:write", "design:content:read", "design:content:write", "design:meta:read"];

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function canvaAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  return `https://www.canva.com/api/oauth/authorize?${new URLSearchParams({
    code_challenge: p.challenge,
    code_challenge_method: "s256",
    scope: CANVA_SCOPES.join(" "),
    response_type: "code",
    client_id: p.clientId,
    state: p.state,
    redirect_uri: p.redirectUri,
  })}`;
}

export function canvaTokenRequest(p: { clientId: string; clientSecret: string } & ({ code: string; verifier: string; redirectUri: string } | { refreshToken: string })): RequestInit {
  const form: Record<string, string> =
    "refreshToken" in p
      ? { grant_type: "refresh_token", refresh_token: p.refreshToken }
      : { grant_type: "authorization_code", code: p.code, code_verifier: p.verifier, redirect_uri: p.redirectUri };
  return {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${p.clientId}:${p.clientSecret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  };
}

/** Header Canva requires on POST /asset-uploads (name must be base64). */
export function canvaUploadHeaders(accessToken: string, name: string): Record<string, string> {
  return {
    authorization: `Bearer ${accessToken}`,
    "content-type": "application/octet-stream",
    "asset-upload-metadata": JSON.stringify({ name_base64: Buffer.from(name.slice(0, 50)).toString("base64") }),
  };
}

/** Pixel size of the canvas for a format (leaflets map to A-series at 150 dpi). */
export function designSize(format: ContentFormat, paper?: "A4" | "A5" | "LETTER" | null): { width: number; height: number } {
  if (format === "leaflet") return { A4: { width: 1240, height: 1754 }, A5: { width: 874, height: 1240 }, LETTER: { width: 1275, height: 1650 } }[paper ?? "A4"];
  if (isEmailFormat(format)) return { width: 600, height: 1200 };
  const f = FORMATS[format];
  return { width: f.width, height: f.height };
}

export function canvaDesignBody(p: { assetId: string; title: string; format: ContentFormat; paper?: "A4" | "A5" | "LETTER" | null }) {
  const s = designSize(p.format, p.paper);
  return { design_type: { type: "custom", width: s.width, height: s.height }, asset_id: p.assetId, title: p.title.slice(0, 255) || "Chairside design" };
}

/**
 * Which editors a practice can use: Studio is for everyone; Canva and Adobe
 * Express need Studio Pro, and run "sandbox" (built-in editor stands in) until keys exist.
 */
export function editorAvailability(pro: boolean, env: Record<string, string | undefined>): Record<EditorKey, EditorAvailability> {
  const canvaKeys = Boolean(env.CANVA_CLIENT_ID?.trim() && env.CANVA_CLIENT_SECRET?.trim());
  const adobeKey = Boolean(env.NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID?.trim() ?? env.ADOBE_EXPRESS_CLIENT_ID?.trim());
  return {
    studio: "live",
    canva: !pro ? "locked" : canvaKeys ? "live" : "sandbox",
    adobe_express: !pro ? "locked" : adobeKey ? "live" : "sandbox",
  };
}

/** The plan a completed Stripe Checkout bought (from our own session metadata, never the client). */
export function planFromCheckout(metadata: Record<string, string> | undefined, priceId: string | undefined, env: Record<string, string | undefined>): "studio" | "studio_pro" {
  if (metadata?.plan === "studio_pro") return "studio_pro";
  if (priceId && env.STRIPE_PRO_PRICE_ID && priceId === env.STRIPE_PRO_PRICE_ID) return "studio_pro";
  return "studio";
}

/** Strict check for image data coming back from a browser editor. */
export function parseImageDataUrl(dataUrl: string, maxBytes = 15 * 1024 * 1024): { contentType: "image/png" | "image/jpeg"; bytes: Buffer } | null {
  const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length || bytes.length > maxBytes) return null;
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if ((m[1] === "image/png" && !png) || (m[1] === "image/jpeg" && !jpg)) return null;
  return { contentType: m[1] as "image/png" | "image/jpeg", bytes };
}
