import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import { PDFDocument, StandardFonts } from "pdf-lib";
import PptxGenJS from "pptxgenjs";
import { describe, expect, it } from "vitest";
import {
  chunkSections,
  detectSourceType,
  DevHashEmbedder,
  estimateTokens,
  extractDocument,
  type Section,
} from "../src";

async function makePdf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([595, 842]);
    lines.forEach((line, i) => page.drawText(line, { x: 50, y: 780 - i * 18, size: 12, font }));
  }
  return doc.save();
}

async function makePptx(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  const s1 = pptx.addSlide();
  s1.addText("Implant survival", { placeholder: "title", x: 0.5, y: 0.3, w: 9, h: 1 });
  s1.addText("Ten-year survival of single implants is around 95% in healthy non-smokers.", { x: 0.5, y: 1.5, w: 9, h: 1 });
  s1.addNotes("Mention smoking and diabetes as risk factors.");
  const s2 = pptx.addSlide();
  s2.addText("Peri-implantitis & maintenance", { x: 0.5, y: 0.3, w: 9, h: 1 });
  s2.addText("Recall every 3-6 months with probing depths recorded.", { x: 0.5, y: 1.5, w: 9, h: 1 });
  const out = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return new Uint8Array(out);
}

async function makeDocx(): Promise<Uint8Array> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: "Implant–abutment connections", heading: HeadingLevel.HEADING_1 }),
          new Paragraph("Internal conical connections reduce micro-movement at the interface."),
          new Paragraph({ text: "Screw loosening", heading: HeadingLevel.HEADING_2 }),
          new Paragraph("External hex connections show higher rates of screw loosening."),
        ],
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

describe("detectSourceType", () => {
  it("maps supported extensions and rejects legacy formats", () => {
    expect(detectSourceType("Seminar 3.PDF")).toBe("pdf");
    expect(detectSourceType("deck.pptx")).toBe("pptx");
    expect(detectSourceType("notes.docx")).toBe("docx");
    expect(detectSourceType("notes.md")).toBe("markdown");
    expect(detectSourceType("notes.txt")).toBe("text");
    expect(() => detectSourceType("old.ppt")).toThrow(/Unsupported/);
  });
});

describe("extractDocument", () => {
  it("reads PDF text page by page", async () => {
    const pdf = await makePdf([
      ["Osseointegration", "Bone bonds directly to the titanium surface over 3-6 months."],
      ["Loading protocols", "Immediate loading needs primary stability above 35 Ncm."],
    ]);
    const doc = await extractDocument(pdf, "pdf");
    expect(doc.pageCount).toBe(2);
    expect(doc.sections.map((s) => s.index)).toEqual([1, 2]);
    expect(doc.sections[1].text).toContain("primary stability");
  });

  it("reads PPTX slides, titles and speaker notes", async () => {
    const doc = await extractDocument(await makePptx(), "pptx");
    expect(doc.pageCount).toBe(2);
    expect(doc.sections[0].heading).toBe("Implant survival");
    expect(doc.sections[0].text).toContain("Speaker notes:");
    expect(doc.sections[0].text).toContain("diabetes");
    expect(doc.sections[1].text).toContain("Peri-implantitis & maintenance");
  });

  it("splits DOCX by headings", async () => {
    const doc = await extractDocument(await makeDocx(), "docx");
    expect(doc.sections.map((s) => s.heading)).toEqual(["Implant–abutment connections", "Screw loosening"]);
    expect(doc.sections[1].text).toContain("External hex");
  });

  it("splits Markdown by headings", async () => {
    const md = "# Aftercare\nSoft diet for 48 hours.\n\n## Cleaning\nUse interdental brushes daily.";
    const doc = await extractDocument(new TextEncoder().encode(md), "markdown");
    expect(doc.sections).toHaveLength(2);
    expect(doc.sections[1]).toMatchObject({ heading: "Cleaning", kind: "section" });
  });
});

describe("chunkSections", () => {
  it("merges short slides and records the slide range", () => {
    const sections: Section[] = [1, 2, 3].map((n) => ({
      text: `Slide ${n} content about implant planning and CBCT assessment.`,
      heading: `Title ${n}`,
      index: n,
      kind: "slide",
    }));
    const chunks = chunkSections(sections);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].location).toEqual({ slides: [1, 3] });
    expect(chunks[0].content).toContain("[Slide 2]");
  });

  it("splits long sections near the target size with overlap", () => {
    const sentence = "Bone quality influences primary stability and the choice of loading protocol. ";
    const long = Array.from({ length: 120 }, () => sentence).join("");
    const chunks = chunkSections([{ text: long, heading: "Bone", index: 4, kind: "page" }], {
      targetTokens: 200,
      overlapTokens: 30,
    });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.tokenEstimate).toBeLessThanOrEqual(260);
      expect(c.location).toEqual({ page: 4 });
    }
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });

  it("never merges pages with slides and drops empty fragments", () => {
    const chunks = chunkSections([
      { text: "A page about sinus lifts and residual bone height.", heading: null, index: 1, kind: "page" },
      { text: "A slide about crestal approaches.", heading: null, index: 1, kind: "slide" },
      { text: "   ", heading: null, index: 2, kind: "slide" },
    ]);
    expect(chunks).toHaveLength(2);
    expect(estimateTokens("abcd")).toBe(1);
  });
});

describe("DevHashEmbedder", () => {
  it("returns unit vectors that rank lexical matches first", async () => {
    const e = new DevHashEmbedder();
    const [q, hit, miss] = await e.embed([
      "how long does osseointegration take",
      "Osseointegration takes 3-6 months before loading.",
      "Whitening sensitivity usually settles within days.",
    ]);
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
    expect(q).toHaveLength(1024);
    expect(Math.hypot(...q)).toBeCloseTo(1, 6);
    expect(dot(q, hit)).toBeGreaterThan(dot(q, miss));
  });
});
