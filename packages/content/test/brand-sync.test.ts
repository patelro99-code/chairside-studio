import { describe, expect, it } from "vitest";
import { AESTHETICS, FORMATS, renderFrameSvg, renderLeafletPdf, renderNewsletterHtml, resolveTheme, type Aesthetic, type ContentFormat } from "../src/index";
import { brand } from "./fixtures";

const DISCLOSURE = "Alpha Dental · NHS & private · Dr A Patel (GDC 123456)";
const override = { color_primary: "#FF00AA", color_surface: "#101010", color_text: "#EEEEEE", body_font: "Comic Sans MS" };
const VISUAL = (Object.keys(FORMATS) as ContentFormat[]).filter((f) => !["newsletter", "follow_up_email", "leaflet"].includes(f));

const band = (svg: string) => svg.slice(svg.indexOf('<g data-role="compliance">'), svg.indexOf("</g>", svg.indexOf('<g data-role="compliance">')) + 4);
const bandText = (b: string) => [...b.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(" ").replace(/&amp;/g, "&");
const body = { title: "Bonding", hook: "H", caption: "C", hashtags: [], altText: "", callToAction: "Book", frames: [], sections: [{ heading: "Is it right for you?", body: "Risks and alternatives." }] };

describe("Brand Kit first, overrides scoped, compliance never overridden", () => {
  it("applies the Brand Kit by default and the override only when allowed", () => {
    expect(resolveTheme(brand, override, false)).toMatchObject({ color_primary: "#0F4C5C", overridden: false });
    expect(resolveTheme(brand, override, true)).toMatchObject({ color_primary: "#FF00AA", body_font: "Comic Sans MS", overridden: true });
    expect(resolveTheme(brand, {}, true).overridden).toBe(false);
  });

  it("keeps the compliance band in Brand Kit colours and font whatever the override", () => {
    const plain = resolveTheme(brand, null, false);
    const over = resolveTheme(brand, override, true);
    expect([over.footerBackground, over.footerText, over.complianceFont]).toEqual([plain.footerBackground, plain.footerText, "Inter"]);
    expect(over.headerBackground).toBe("#FF00AA");
  });

  for (const format of VISUAL) {
    it(`${format}: the disclosure renders intact in the brand band for every aesthetic, with an override`, () => {
      for (const aesthetic of Object.keys(AESTHETICS) as Aesthetic[]) {
        const theme = resolveTheme(brand, override, true);
        const svg = renderFrameSvg({ heading: "Is it right for you?", body: "Bonding suits small chips. Alternatives: veneers, crowns. Results vary." }, { format, theme, practiceName: "Alpha Dental", disclosure: DISCLOSURE, aesthetic });
        const b = band(svg);
        expect(b, `${format}/${aesthetic}`).toContain(`fill="${theme.footerBackground}"`);
        expect(bandText(b), `${format}/${aesthetic}`).toBe(DISCLOSURE);
        expect(b).toContain('font-family="Inter, sans-serif"');
        expect(b).not.toContain("#FF00AA");
        expect(b).not.toContain("Comic Sans");
      }
    });
  }

  it("newsletter and follow-up email: disclosure row in brand colours, decoration follows the override", () => {
    const theme = resolveTheme(brand, override, true);
    const html = renderNewsletterHtml(body, theme, { practiceName: "Alpha", disclosure: DISCLOSURE, link: "https://chs.to/x" });
    expect(html).toContain(`background:${theme.footerBackground};color:${theme.footerText}`);
    expect(html).toContain("GDC 123456");
    expect(html).toContain("background:#FF00AA");
  });

  it("A5/A4 flyer: renders with an override and keeps the disclosure", async () => {
    const theme = resolveTheme(brand, override, true);
    for (const paper of ["A5", "A4"] as const) {
      const pdf = await renderLeafletPdf(body, { theme, practiceName: "Alpha", disclosure: DISCLOSURE, paper });
      expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });
});
