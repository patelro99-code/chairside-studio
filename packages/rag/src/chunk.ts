import type { Chunk, Location, Section } from "./types";

export interface ChunkOptions {
  /** Target chunk size in (approximate) tokens. */
  targetTokens?: number;
  /** Tokens of the previous chunk repeated at the start of the next, within a section. */
  overlapTokens?: number;
  /** Chunks smaller than this are merged into a neighbour where possible. */
  minTokens?: number;
}

const DEFAULTS: Required<ChunkOptions> = { targetTokens: 800, overlapTokens: 100, minTokens: 40 };

/** ~4 characters per token for English/Portuguese prose. Good enough for sizing. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

interface Piece {
  text: string;
  heading: string | null;
  index: number | null;
  kind: Section["kind"];
}

/**
 * Split sections into embedding-sized chunks.
 *  - Short consecutive sections (e.g. sparse slides or PDF pages) are merged,
 *    and the chunk records the page/slide range it spans.
 *  - Long sections are split on paragraph, then sentence boundaries, with a small
 *    overlap so a sentence that straddles a cut is still retrievable.
 */
export function chunkSections(sections: Section[], options: ChunkOptions = {}): Chunk[] {
  const opts = { ...DEFAULTS, ...options };
  const pieces: Piece[] = [];

  for (const section of sections) {
    if (!section.text.trim()) continue;
    if (estimateTokens(section.text) <= opts.targetTokens) {
      pieces.push({ ...section });
      continue;
    }
    for (const part of splitLongText(section.text, opts.targetTokens, opts.overlapTokens)) {
      pieces.push({ ...section, text: part });
    }
  }

  // Greedily merge small neighbouring pieces up to the target size.
  const chunks: Chunk[] = [];
  let group: Piece[] = [];
  let groupTokens = 0;

  const flush = () => {
    if (group.length === 0) return;
    const content = group
      .map((p) => (p.kind === "slide" && group.length > 1 ? `[Slide ${p.index}] ${p.text}` : p.text))
      .join("\n\n");
    chunks.push({
      chunkIndex: chunks.length,
      content,
      heading: group.find((p) => p.heading)?.heading ?? null,
      location: locationOf(group),
      tokenEstimate: estimateTokens(content),
    });
    group = [];
    groupTokens = 0;
  };

  for (const piece of pieces) {
    const tokens = estimateTokens(piece.text);
    const sameKind = group.length === 0 || group[0].kind === piece.kind;
    if (group.length > 0 && (!sameKind || groupTokens + tokens > opts.targetTokens)) {
      flush();
    }
    group.push(piece);
    groupTokens += tokens;
    if (groupTokens >= opts.targetTokens) flush();
  }
  flush();

  // Fold a tiny trailing chunk into its predecessor.
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (
      last.tokenEstimate < opts.minTokens &&
      family(prev.location) === family(last.location) &&
      prev.tokenEstimate + last.tokenEstimate <= opts.targetTokens * 1.25
    ) {
      prev.content = `${prev.content}\n\n${last.content}`;
      prev.tokenEstimate = estimateTokens(prev.content);
      prev.location = mergeLocations(prev.location, last.location);
      chunks.pop();
    }
  }

  return chunks.filter((c) => c.content.trim().length >= 20);
}

function splitLongText(text: string, targetTokens: number, overlapTokens: number): string[] {
  const maxChars = targetTokens * 4;
  const overlapChars = overlapTokens * 4;

  // Units: paragraphs, and sentences for paragraphs that are still too long.
  const units: string[] = [];
  for (const para of text.split(/\n{2,}/)) {
    if (para.length <= maxChars) {
      units.push(para);
      continue;
    }
    const sentences = para.match(/[^.!?\n]+[.!?]+["')\]]?\s*|[^.!?\n]+$/g) ?? [para];
    for (const s of sentences) {
      if (s.length <= maxChars) units.push(s.trim());
      else for (let i = 0; i < s.length; i += maxChars) units.push(s.slice(i, i + maxChars)); // pathological run-on
    }
  }

  const parts: string[] = [];
  let current = "";
  for (const unit of units) {
    if (current && current.length + unit.length + 2 > maxChars) {
      parts.push(current.trim());
      const tail = current.slice(-overlapChars);
      const cut = tail.search(/[.!?]\s/);
      current = (cut >= 0 ? tail.slice(cut + 2) : tail).trimStart();
    }
    current = current ? `${current}\n\n${unit}` : unit;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function locationOf(group: Piece[]): Location {
  const first = group[0];
  const last = group[group.length - 1];
  if (first.index == null || last.index == null) {
    return first.heading ? { section: first.heading } : {};
  }
  if (first.kind === "slide") {
    return first.index === last.index ? { slide: first.index } : { slides: [first.index, last.index] };
  }
  return first.index === last.index ? { page: first.index } : { pages: [first.index, last.index] };
}

function family(l: Location): "page" | "slide" | "section" {
  if ("page" in l || "pages" in l) return "page";
  if ("slide" in l || "slides" in l) return "slide";
  return "section";
}

function mergeLocations(a: Location, b: Location): Location {
  const range = (l: Location): [number, number] | null => {
    if ("page" in l) return [l.page, l.page];
    if ("pages" in l) return l.pages;
    if ("slide" in l) return [l.slide, l.slide];
    if ("slides" in l) return l.slides;
    return null;
  };
  const ra = range(a);
  const rb = range(b);
  if (!ra || !rb) return a;
  const merged: [number, number] = [Math.min(ra[0], rb[0]), Math.max(ra[1], rb[1])];
  return "slide" in a || "slides" in a ? { slides: merged } : { pages: merged };
}
