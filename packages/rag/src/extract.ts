import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import type { ExtractedDocument, Section, SourceType } from "./types";

export const MIME_BY_SOURCE: Record<SourceType, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  text: "text/plain",
  markdown: "text/markdown",
};

const EXTENSION_TO_SOURCE: Record<string, SourceType> = {
  pdf: "pdf",
  pptx: "pptx",
  docx: "docx",
  txt: "text",
  md: "markdown",
  markdown: "markdown",
};

/** Decide the source type from the file name. Legacy .ppt/.doc are rejected on purpose. */
export function detectSourceType(filename: string): SourceType {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const type = EXTENSION_TO_SOURCE[ext];
  if (!type) {
    throw new Error(
      `Unsupported file type ".${ext}". Upload PDF, PPTX, DOCX, TXT or MD (save old .ppt/.doc files as .pptx/.docx first).`,
    );
  }
  return type;
}

export async function extractDocument(data: Uint8Array, sourceType: SourceType): Promise<ExtractedDocument> {
  switch (sourceType) {
    case "pdf":
      return extractPdf(data);
    case "pptx":
      return extractPptx(data);
    case "docx":
      return extractDocx(data);
    case "markdown":
      return extractMarkdown(new TextDecoder("utf-8").decode(data));
    case "text":
      return extractPlainText(new TextDecoder("utf-8").decode(data));
  }
}

// ---------------------------------------------------------------------------
// PDF: one section per page
// ---------------------------------------------------------------------------

async function extractPdf(data: Uint8Array): Promise<ExtractedDocument> {
  // unpdf/pdf.js may detach the buffer it is given, so pass a copy.
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { totalPages, text } = await extractPdfText(pdf, { mergePages: false });
  const sections: Section[] = text
    .map((pageText, i) => ({
      text: normaliseWhitespace(pageText),
      heading: firstLine(pageText),
      index: i + 1,
      kind: "page" as const,
    }))
    .filter((s) => s.text.length > 0);

  if (sections.length === 0) {
    throw new Error(
      "No selectable text found in this PDF. It is probably scanned images; export it with text (or run OCR) and upload again.",
    );
  }
  return { sourceType: "pdf", sections, pageCount: totalPages };
}

// ---------------------------------------------------------------------------
// PPTX: one section per slide, including speaker notes
// ---------------------------------------------------------------------------

async function extractPptx(data: Uint8Array): Promise<ExtractedDocument> {
  const zip = await JSZip.loadAsync(data);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => slideNumber(a) - slideNumber(b));

  if (slidePaths.length === 0) {
    throw new Error("This file has no slides. Is it a valid .pptx?");
  }

  const sections: Section[] = [];
  for (const path of slidePaths) {
    const n = slideNumber(path);
    const xml = await zip.file(path)!.async("string");
    const title = slideTitle(xml);
    const body = drawingParagraphs(xml);

    let notes = "";
    const relsFile = zip.file(`ppt/slides/_rels/slide${n}.xml.rels`);
    if (relsFile) {
      const rels = await relsFile.async("string");
      const target = /Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(rels)?.[1];
      const notesFile = target ? zip.file(`ppt/notesSlides/${target}`) : null;
      if (notesFile) {
        notes = drawingParagraphs(await notesFile.async("string"))
          .filter((line) => !/^\d+$/.test(line)) // drop the slide-number placeholder
          .join("\n");
      }
    }

    const text = [body.join("\n"), notes ? `Speaker notes:\n${notes}` : ""].filter(Boolean).join("\n\n");
    if (text.trim()) {
      sections.push({ text: text.trim(), heading: title ?? body[0] ?? null, index: n, kind: "slide" });
    }
  }

  if (sections.length === 0) {
    throw new Error("No text found on any slide. Slides that are only images cannot be indexed.");
  }
  return { sourceType: "pptx", sections, pageCount: slidePaths.length };
}

function slideNumber(path: string): number {
  return Number(/(\d+)\.xml$/.exec(path)?.[1] ?? 0);
}

/** Text of each <a:p> paragraph in a DrawingML part. */
function drawingParagraphs(xml: string): string[] {
  const paragraphs: string[] = [];
  for (const match of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const runs = [...match[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1]));
    const line = normaliseWhitespace(runs.join(""));
    if (line) paragraphs.push(line);
  }
  return paragraphs;
}

/** Text of the shape whose placeholder type is title or ctrTitle. */
function slideTitle(xml: string): string | null {
  for (const shape of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    if (/<p:ph\b[^>]*type="(title|ctrTitle)"/.test(shape[0])) {
      const text = drawingParagraphs(shape[0]).join(" ");
      if (text) return text;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// DOCX: one section per heading (H1-H3)
// ---------------------------------------------------------------------------

async function extractDocx(data: Uint8Array): Promise<ExtractedDocument> {
  const { value: html } = await mammoth.convertToHtml({ buffer: Buffer.from(data) });
  const sections: Section[] = [];
  let heading: string | null = null;
  let lines: string[] = [];

  const flush = () => {
    const text = normaliseWhitespace(lines.join("\n"));
    if (text) sections.push({ text, heading, index: null, kind: "section" });
    lines = [];
  };

  for (const m of html.matchAll(/<(h[1-6]|p|li|td|th)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const tag = m[1];
    const text = normaliseWhitespace(decodeXml(m[2].replace(/<[^>]+>/g, " ")));
    if (!text) continue;
    if (/^h[1-3]$/.test(tag)) {
      flush();
      heading = text;
    } else {
      lines.push(tag === "li" ? `• ${text}` : text);
    }
  }
  flush();

  if (sections.length === 0) throw new Error("No text found in this Word document.");
  return { sourceType: "docx", sections, pageCount: null };
}

// ---------------------------------------------------------------------------
// Markdown and plain text (clinical notes)
// ---------------------------------------------------------------------------

function extractMarkdown(source: string): ExtractedDocument {
  const sections: Section[] = [];
  let heading: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    const text = normaliseWhitespace(lines.join("\n"));
    if (text) sections.push({ text, heading, index: null, kind: "section" });
    lines = [];
  };
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const h = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      heading = h[2];
    } else {
      lines.push(line);
    }
  }
  flush();
  if (sections.length === 0) throw new Error("This file is empty.");
  return { sourceType: "markdown", sections, pageCount: null };
}

function extractPlainText(source: string): ExtractedDocument {
  const text = normaliseWhitespace(source);
  if (!text) throw new Error("This file is empty.");
  return { sourceType: "text", sections: [{ text, heading: null, index: null, kind: "section" }], pageCount: null };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Collapse runs of spaces, keep paragraph breaks, strip control characters. */
export function normaliseWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstLine(text: string): string | null {
  const line = normaliseWhitespace(text).split("\n")[0]?.trim();
  return line ? line.slice(0, 160) : null;
}

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}
