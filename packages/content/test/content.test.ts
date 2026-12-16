import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  buildPrompt,
  checkCompliance,
  contrastBetween,
  draftText,
  enabledRegions,
  extractiveDraft,
  framesFor,
  isSlug,
  newSlug,
  parseDraft,
  qrColours,
  qrSvg,
  renderFrameSvg,
  renderLeafletPdf,
  renderNewsletterHtml,
  resolveTheme,
  validDestination,
  withUtm,
  winAnsiSafe,
  type ComplianceContext,
  type SourcePassage,
} from "../src/index";

const brand = {
  color_primary: "#1F4E5F",
  color_secondary: "#7FB3C2",
  color_accent: "#E9C46A",
  color_surface: "#FAFAF7",
  color_text: "#1D2A30",
  heading_font: "Playfair Display",
  body_font: "Inter",
  heading_font_print_fallback: "Georgia, Times, serif",
  body_font_print_fallback: "Helvetica, Arial, sans-serif",
  style_preset: "clinical_minimalist",
};

const ctx: ComplianceContext = {
  region: "uk",
  practiceName: "Alpha Dental",
  nhsStatus: "mixed",
  clinicians: [{ name: "Dr A Example", registration: "123456" }],
  usesPatientImage: true,
  isBeforeAfter: true,
  identifiableImage: false,
  consentRecorded: true,
  mentionsPrice: false,
};

const sources: SourcePassage[] = [
  {
    documentTitle: "Implant aftercare seminar",
    heading: "Healing",
    location: { page: 3 },
    evidenceLevel: "systematic_review",
    content:
      "Osseointegration of dental implants typically takes between three and six months depending on bone quality. Patients should avoid chewing hard foods on the implant site during early healing. Smoking is associated with a higher rate of implant failure and peri-implantitis. Regular hygiene reviews help detect peri-implant mucositis before it progresses.",
  },
];

describe("UK compliance", () => {
  it("passes clean copy and builds GDC disclosures", () => {
    const r = checkCompliance("Healing after an implant usually takes a few months, depending on bone quality. We'll keep you comfortable.", ctx);
    expect(r.passed).toBe(true);
    expect(r.status).toBe("needs_clinician_signoff");
    expect(r.disclosures[0]).toBe("Alpha Dental · NHS & private · Dr A Example GDC 123456");
    expect(r.disclosures[1]).toMatch(/results vary/);
  });

  it.each([
    ["The best implants in Kent", "uk.superlative"],
    ["Guaranteed results for life", "uk.guarantee"],
    ["A completely painless procedure", "uk.painless"],
    ["Book your Botox today", "uk.pom"],
    ["Our implant specialist will see you", "uk.specialist"],
    ["This cures gum disease", "uk.cure"],
  ])("blocks %s", (text, rule) => {
    const r = checkCompliance(text, ctx);
    expect(r.passed).toBe(false);
    expect(r.findings.map((f) => f.rule)).toContain(rule);
  });

  it("requires GDC numbers and NHS status", () => {
    const r = checkCompliance("Hello", { ...ctx, isBeforeAfter: false, usesPatientImage: false, nhsStatus: null, clinicians: [{ name: "Dr B", registration: null }] });
    expect(r.findings.map((f) => f.rule).sort()).toEqual(["uk.gdc_number", "uk.nhs_status"]);
  });

  it("blocks identifiable images without recorded consent", () => {
    expect(checkCompliance("Results vary.", { ...ctx, identifiableImage: true, consentRecorded: false }).passed).toBe(false);
    expect(checkCompliance("Results vary.", { ...ctx, identifiableImage: true, consentRecorded: true }).passed).toBe(true);
  });

  it("region modules apply their own rules and only enabled regions load", () => {
    expect(checkCompliance("Read our patients' 5 star review", { ...ctx, region: "au" }).passed).toBe(false);
    expect(checkCompliance("Clareamento por R$ 500", { ...ctx, region: "br" }).passed).toBe(false);
    expect(checkCompliance("Hello", { ...ctx, region: "us", usesPatientImage: true }).findings[0].rule).toBe("us.hipaa_authorization");
    expect(enabledRegions(undefined)).toEqual(["global", "uk", "eu", "br", "us", "au"]);
    expect(enabledRegions("uk, au,xx")).toEqual(["global", "uk", "au"]);
  });
});

describe("drafting", () => {
  it("extractive drafts use only source sentences and fit the format", () => {
    const d = extractiveDraft({ format: "carousel", topic: "implant healing", audience: "patients", sources, voice: {}, practiceName: "Alpha Dental" });
    expect(d.frames.length).toBeGreaterThanOrEqual(3);
    const sourceText = sources[0].content;
    for (const f of d.frames.slice(1, -1)) expect(sourceText).toContain(f.body);
    expect(checkCompliance(draftText(d), ctx).passed).toBe(true);
  });

  it("prompts carry grounding and UK rules; untrusted model JSON is validated", () => {
    const p = buildPrompt({ format: "reel", topic: "implants", audience: "patients", sources, voice: { spelling: "en-GB" }, practiceName: "Alpha" });
    expect(p.system).toMatch(/ONLY facts/);
    expect(p.user).toContain("[1] Implant aftercare seminar");
    const parsed = parseDraft(
      'Sure! {"title":"T","hook":"H","caption":"C","hashtags":["#ok","bad tag"],"altText":"A","frames":[{"heading":"a","body":"b","seconds":99}],"sections":[],"callToAction":"Book"}',
      "reel",
    );
    expect(parsed.hashtags).toEqual(["#ok"]);
    expect(parsed.frames[0].seconds).toBe(15);
  });
});

describe("theme enforcement", () => {
  it("uses the brand theme unless override is allowed", () => {
    expect(resolveTheme(brand, { color_primary: "#FF0000" }, false).color_primary).toBe("#1F4E5F");
    const t = resolveTheme(brand, { color_primary: "#FF0000" }, true);
    expect(t.color_primary).toBe("#FF0000");
    expect(t.overridden).toBe(true);
  });

  it("keeps compliance text legible whatever colours are chosen", () => {
    const t = resolveTheme(brand, { color_primary: "#FFFF66", color_surface: "#FFFFF0", color_text: "#EEEEEE" }, true);
    expect(contrastBetween(t.footerText, t.footerBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrastBetween(t.bodyColor, t.color_surface)).toBeGreaterThanOrEqual(4.5);
    expect(t.adjustments.length).toBeGreaterThan(0);
  });
});

describe("rendering", () => {
  const theme = resolveTheme(brand, null, false);
  const body = extractiveDraft({ format: "carousel", topic: "implant healing", audience: "patients", sources, voice: {}, practiceName: "Alpha" });

  it("renders escaped SVG frames with the disclosure footer", () => {
    const svg = renderFrameSvg({ heading: "<script>x</script> & more", body: "Body" }, { format: "social_post", theme, practiceName: "Alpha", disclosure: "Alpha · GDC 123456" });
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("GDC 123456");
    expect(svg).toContain('width="1080" height="1350"');
    expect(framesFor("social_post", body)).toHaveLength(1);
  });

  it("builds A4, A5 and US Letter PDFs with bleed and a QR code", async () => {
    const qr = await (await import("qrcode")).default.toBuffer("https://x.test/l/abc", { type: "png" });
    for (const paper of ["A4", "A5", "LETTER"] as const) {
      const bytes = await renderLeafletPdf(
        { ...body, sections: Array.from({ length: 8 }, (_, i) => ({ heading: `Section ${i}`, body: sources[0].content })) },
        { paper, theme, practiceName: "Alpha “Dental”", disclosure: "Alpha · GDC 123456", qrPng: qr, qrLabel: "Scan for aftercare video" },
      );
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
      const trim = pdf.getPage(0).getTrimBox();
      expect(Math.round(trim.width)).toBe(Math.round({ A4: 595.28, A5: 419.53, LETTER: 612 }[paper]));
    }
    expect(winAnsiSafe("“Hi” — ok…")).toBe('"Hi" - ok...');
  });

  it("renders email-safe newsletter HTML", () => {
    const html = renderNewsletterHtml(body, theme, { practiceName: "Alpha", disclosure: "Alpha · GDC 123456", link: "https://x.test/l/abc" });
    expect(html).toContain('role="presentation"');
    expect(html).toContain("https://x.test/l/abc");
  });
});

describe("links and QR", () => {
  it("generates unambiguous slugs and validates destinations", () => {
    const s = newSlug();
    expect(isSlug(s)).toBe(true);
    expect(isSlug("abc0O")).toBe(false);
    expect(validDestination("example.com/x")).toBe("https://example.com/x");
    expect(validDestination("javascript:alert(1)")).toBeNull();
    expect(validDestination("https://me.app/l/abc", "me.app")).toBeNull();
    expect(validDestination("https://u:p@x.com")).toBeNull();
    expect(withUtm("https://x.com/?utm_source=keep", { source: "qr", medium: "print", campaign: "c" })).toBe("https://x.com/?utm_source=keep&utm_medium=print&utm_campaign=c");
  });

  it("falls back to dark modules when the brand colour won't scan", async () => {
    expect(qrColours("#1F4E5F").branded).toBe(true);
    expect(qrColours("#E9C46A")).toEqual({ dark: "#111111", light: "#FFFFFF", branded: false });
    expect(await qrSvg("https://x.test", "#1F4E5F")).toContain("<svg");
  });
});
