import { describe, expect, it } from "vitest";
import {
  analyseTone,
  assertPublicHost,
  buildBrandSuggestion,
  contrastRatio,
  extractFromCss,
  extractFromHtml,
  firstUsefulFont,
  isPrivateAddress,
  normaliseWebsiteUrl,
  parseColor,
  pickPalette,
  socialHandleFromUrl,
  toHex,
  UnsafeUrlError,
} from "../src";

const SITE = `<!doctype html><html><head>
<title>Riverside Dental Care | Family dentist in Epping</title>
<meta name="description" content="We're a friendly family dental practice in Epping offering check-ups, hygiene and implants.">
<meta name="theme-color" content="#0b6e6e">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600&family=Lato:wght@400;700&display=swap">
<link rel="stylesheet" href="/assets/site.css">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
  :root { --brand-primary: #0b6e6e; --brand-accent: #f2a541; --grey-100: #f7f7f7; }
  body { background: #ffffff; color: #222831; font-family: "Lato", Arial, sans-serif; }
  h1, h2 { font-family: "Playfair Display", Georgia, serif; color: #0b6e6e; }
  .btn-primary { background-color: #0b6e6e; color: #fff; }
  .cta { background: #f2a541; }
  .icons { font-family: "Font Awesome 6 Free"; }
</style></head><body>
<header><a href="/"><img class="site-logo" src="/img/riverside-logo.svg" alt="Riverside Dental Care"></a></header>
<main>
<h1>Gentle, modern dentistry for the whole family</h1>
<p>We take time to explain every option so you can make the choice that's right for you and your family.</p>
<p>Our team welcomes nervous patients and we're always happy to answer your questions before treatment begins.</p>
</main>
<footer>
  <a href="https://www.instagram.com/riversidedental/">Instagram</a>
  <a href="https://facebook.com/RiversideDentalEpping">Facebook</a>
  <a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a>
  <a href="https://www.tiktok.com/@riverside.dental">TikTok</a>
  <p>© 2026 Riverside Dental Care. All rights reserved.</p>
</footer></body></html>`;

describe("colour utilities", () => {
  it("parses common CSS colour syntaxes and rejects transparent", () => {
    expect(toHex(parseColor("#0b6e6e")!)).toBe("#0B6E6E");
    expect(toHex(parseColor("#fff")!)).toBe("#FFFFFF");
    expect(toHex(parseColor("rgb(11, 110, 110)")!)).toBe("#0B6E6E");
    expect(toHex(parseColor("rgb(11 110 110 / 90%)")!)).toBe("#0B6E6E");
    expect(toHex(parseColor("hsl(180, 82%, 24%)")!)).toMatch(/^#0[0-9A-F]6[0-9A-F]6[0-9A-F]$/);
    expect(parseColor("rgba(0,0,0,0.1)")).toBeNull();
    expect(parseColor("transparent")).toBeNull();
  });

  it("computes WCAG contrast", () => {
    expect(contrastRatio(parseColor("#000")!, parseColor("#fff")!)).toBeCloseTo(21, 0);
    expect(contrastRatio(parseColor("#777")!, parseColor("#fff")!)).toBeLessThan(4.5);
  });

  it("picks a sensible palette and guarantees readable text", () => {
    const { palette } = pickPalette([
      { hex: "#0B6E6E", weight: 50, sources: ["--brand-primary"] },
      { hex: "#F2A541", weight: 20, sources: ["--brand-accent"] },
      { hex: "#FFFFFF", weight: 30, sources: ["body"] },
      { hex: "#999999", weight: 40, sources: ["grey text"] },
    ]);
    expect(palette.primary).toBe("#0B6E6E");
    expect(palette.accent).toBe("#F2A541");
    expect(palette.surface).toBe("#FFFFFF");
    expect(contrastRatio(parseColor(palette.text)!, parseColor(palette.surface)!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("CSS and HTML extraction", () => {
  it("weights brand custom properties above ordinary declarations", () => {
    const { colors } = extractFromCss(":root{--brand-primary:#123456;--spacing-red:#ff0000} p{color:#ff0000}");
    const brand = colors.find((c) => c.sources.includes("--brand-primary"))!;
    const plain = colors.find((c) => c.sources.includes("css:color"))!;
    expect(brand.weight).toBeGreaterThan(plain.weight);
  });

  it("skips generic and icon fonts", () => {
    expect(firstUsefulFont('"Font Awesome 6 Free", sans-serif')).toBeNull();
    expect(firstUsefulFont("'Nunito Sans', Helvetica, sans-serif")).toBe("Nunito Sans");
  });

  it("reads a practice website", () => {
    const s = extractFromHtml(SITE, "https://riverside-dental.example/");
    expect(s.themeColor).toBe("#0B6E6E");
    expect(s.logoCandidates[0].url).toBe("https://riverside-dental.example/img/riverside-logo.svg");
    expect(s.socialHandles).toEqual({
      instagram: "@riversidedental",
      facebook: "RiversideDentalEpping",
      tiktok: "@riverside.dental",
    });
    expect(s.sampleCopy).toContain("nervous patients");
    expect(s.sampleCopy).not.toContain("All rights reserved");
    expect(s.stylesheetUrls).toEqual(["https://riverside-dental.example/assets/site.css"]);
  });

  it("parses social URLs", () => {
    expect(socialHandleFromUrl("https://www.instagram.com/p/Cx123/")).toBeNull();
    expect(socialHandleFromUrl("https://uk.linkedin.com/company/riverside-dental")).toEqual(["linkedin", "company/riverside-dental"]);
  });
});

describe("buildBrandSuggestion", () => {
  it("turns website signals into a Brand Kit", () => {
    const site = extractFromHtml(SITE, "https://riverside-dental.example/");
    const s = buildBrandSuggestion({ site, manualHandles: { linkedin: "company/riverside" }, locale: "en-GB" });
    expect(s.palette.primary).toBe("#0B6E6E");
    expect(s.palette.accent).toBe("#F2A541");
    expect(s.heading_font).toBe("Playfair Display");
    expect(s.body_font).toBe("Lato");
    expect(s.style_preset).toBe("luxury_aesthetic"); // serif headings
    expect(s.tone_of_voice.person).toBe("we");
    expect(s.social_handles.linkedin).toBe("company/riverside");
    expect(s.confidence).toBeGreaterThan(0.7);
  });

  it("falls back to defaults with nothing to go on", () => {
    const s = buildBrandSuggestion({});
    expect(s.palette.primary).toBe("#0F4C5C");
    expect(s.heading_font).toBe("Inter");
    expect(s.notes.length).toBeGreaterThan(0);
  });
});

describe("tone analysis", () => {
  it("detects spelling, person and friendliness", () => {
    const t = analyseTone("We love our patients! We're here for you. Our centre offers anaesthetic options!");
    expect(t.spelling).toBe("en-GB");
    expect(t.person).toBe("we");
    expect(t.formality).toBe("friendly");
    expect(t.reading_age).toBeGreaterThanOrEqual(9);
  });
});

describe("SSRF guard", () => {
  it("normalises and rejects unsafe URLs", () => {
    expect(normaliseWebsiteUrl("riverside-dental.co.uk").toString()).toBe("https://riverside-dental.co.uk/");
    expect(() => normaliseWebsiteUrl("file:///etc/passwd")).toThrow(UnsafeUrlError);
    expect(() => normaliseWebsiteUrl("http://localhost:3000")).toThrow(UnsafeUrlError);
    expect(() => normaliseWebsiteUrl("https://user:pw@example.com")).toThrow(UnsafeUrlError);
    expect(() => normaliseWebsiteUrl("https://example.com:8080")).toThrow(UnsafeUrlError);
  });

  it("recognises private and metadata addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.1.2.3"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });

  it("blocks hostnames that resolve to private addresses (DNS rebinding)", async () => {
    await expect(assertPublicHost(new URL("https://evil.example"), async () => ["93.184.216.34", "10.0.0.5"])).rejects.toThrow(
      UnsafeUrlError,
    );
    await expect(assertPublicHost(new URL("https://ok.example"), async () => ["93.184.216.34"])).resolves.toBeUndefined();
  });
});
