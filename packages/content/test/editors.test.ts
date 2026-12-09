import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canvaAuthorizeUrl, canvaDesignBody, canvaTokenRequest, canvaUploadHeaders, designSize, editorAvailability, parseImageDataUrl, pkcePair, planFromCheckout } from "../src/index";

describe("Canva connector", () => {
  it("uses PKCE (S256) with read/write design scopes", () => {
    const { verifier, challenge } = pkcePair();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    const u = new URL(canvaAuthorizeUrl({ clientId: "cid", redirectUri: "https://app/cb", state: "st", challenge }));
    expect(u.searchParams.get("code_challenge_method")).toBe("s256");
    expect(u.searchParams.get("scope")).toContain("design:content:write");
    expect(u.searchParams.get("redirect_uri")).toBe("https://app/cb");
  });

  it("builds token exchanges with basic auth and the verifier", () => {
    const r = canvaTokenRequest({ clientId: "a", clientSecret: "b", code: "c", verifier: "v", redirectUri: "https://x" });
    expect((r.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("a:b").toString("base64")}`);
    expect(String(r.body)).toContain("code_verifier=v");
    expect(String(canvaTokenRequest({ clientId: "a", clientSecret: "b", refreshToken: "r" }).body)).toContain("grant_type=refresh_token");
  });

  it("encodes upload metadata and sizes designs per format", () => {
    const h = canvaUploadHeaders("tok", "Implants – slide 1");
    expect(JSON.parse(h["asset-upload-metadata"]).name_base64).toBe(Buffer.from("Implants – slide 1").toString("base64"));
    expect(designSize("story")).toEqual({ width: 1080, height: 1920 });
    expect(designSize("leaflet", "A5")).toEqual({ width: 874, height: 1240 });
    expect(canvaDesignBody({ assetId: "A1", title: "x", format: "tv_video" }).design_type).toEqual({ type: "custom", width: 1920, height: 1080 });
  });
});

describe("editor entitlement", () => {
  it("locks external editors unless the practice has Studio Pro", () => {
    expect(editorAvailability(false, { CANVA_CLIENT_ID: "a", CANVA_CLIENT_SECRET: "b" })).toEqual({ studio: "live", canva: "locked", adobe_express: "locked" });
    expect(editorAvailability(true, {})).toEqual({ studio: "live", canva: "sandbox", adobe_express: "sandbox" });
    expect(editorAvailability(true, { CANVA_CLIENT_ID: "a", CANVA_CLIENT_SECRET: "b", NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID: "z" })).toEqual({ studio: "live", canva: "live", adobe_express: "live" });
  });

  it("derives the purchased plan from our own checkout metadata or price", () => {
    expect(planFromCheckout({ plan: "studio_pro" }, undefined, {})).toBe("studio_pro");
    expect(planFromCheckout({}, "price_pro", { STRIPE_PRO_PRICE_ID: "price_pro" })).toBe("studio_pro");
    expect(planFromCheckout({ plan: "anything" }, "price_std", { STRIPE_PRO_PRICE_ID: "price_pro" })).toBe("studio");
  });

  it("accepts only real PNG/JPEG data back from browser editors", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect(parseImageDataUrl(`data:image/png;base64,${png.toString("base64")}`)?.contentType).toBe("image/png");
    expect(parseImageDataUrl(`data:image/png;base64,${Buffer.from("<svg onload=x>").toString("base64")}`)).toBeNull();
    expect(parseImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(parseImageDataUrl(`data:image/png;base64,${png.toString("base64")}`, 4)).toBeNull();
  });
});
