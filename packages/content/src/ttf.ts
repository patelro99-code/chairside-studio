/**
 * The small part of a font library that pdf-lib needs to embed a TrueType font: read glyph numbers and widths, and
 * keep only the letters a document uses. Only for our own bundled .ttf files (TrueType outlines, no ligatures).
 */

interface Glyph {
  id: number;
  advanceWidth: number;
  codePoints: number[];
}

interface Table {
  tag: string;
  offset: number;
  length: number;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function tables(b: Uint8Array): Map<string, Table> {
  const d = view(b);
  const out = new Map<string, Table>();
  for (let i = 0; i < d.getUint16(4); i++) {
    const p = 12 + i * 16;
    const tag = String.fromCharCode(...b.subarray(p, p + 4));
    out.set(tag, { tag, offset: d.getUint32(p + 8), length: d.getUint32(p + 12) });
  }
  return out;
}

function readCmap(b: Uint8Array, at: number): Map<number, number> {
  const d = view(b);
  const map = new Map<number, number>();
  for (let i = 0; i < d.getUint16(at + 2); i++) {
    const s = at + d.getUint32(at + 4 + i * 8 + 4);
    if (d.getUint16(s) !== 4) continue;
    const n = d.getUint16(s + 6) / 2;
    const [end, start, delta, range] = [s + 14, s + 16 + n * 2, s + 16 + n * 4, s + 16 + n * 6];
    for (let k = 0; k < n; k++) {
      const ro = d.getUint16(range + k * 2);
      for (let c = d.getUint16(start + k * 2); c <= d.getUint16(end + k * 2) && c < 0xffff; c++) {
        const raw = ro ? d.getUint16(range + k * 2 + ro + (c - d.getUint16(start + k * 2)) * 2) : c;
        const g = raw || !ro ? (raw + d.getUint16(delta + k * 2)) & 0xffff : 0;
        if (g) map.set(c, g);
      }
    }
    return map;
  }
  throw new Error("This font has no character map Arc can read");
}

function open(b: Uint8Array) {
  const d = view(b);
  const t = tables(b);
  const need = (tag: string) => {
    const x = t.get(tag);
    if (!x) throw new Error(`This font has no ${tag} table`);
    return x;
  };
  const head = need("head").offset;
  const hhea = need("hhea").offset;
  const hmtx = need("hmtx").offset;
  const metrics = d.getUint16(hhea + 34);
  return { d, t, need, head, hhea, map: readCmap(b, need("cmap").offset), count: d.getUint16(need("maxp").offset + 4), width: (g: number) => d.getUint16(hmtx + Math.min(g, metrics - 1) * 4) };
}

/** The same font with the shapes of unused letters removed. Glyph numbers don't change. */
export function keepLetters(b: Uint8Array, text: string): Uint8Array {
  const f = open(b);
  const { d } = f;
  const glyf = f.need("glyf").offset;
  const loca = f.need("loca").offset;
  const wide = d.getInt16(f.head + 50) === 1;
  const at = (g: number) => glyf + (wide ? d.getUint32(loca + g * 4) : d.getUint16(loca + g * 2) * 2);
  const keep = new Set<number>([0]);
  const add = (g: number) => {
    if (keep.has(g)) return;
    keep.add(g);
    const start = at(g);
    if (at(g + 1) === start || d.getInt16(start) >= 0) return;
    // An accented letter is built from other glyphs, so they stay too.
    for (let p = start + 10, more = true; more; ) {
      const flags = d.getUint16(p);
      add(d.getUint16(p + 2));
      p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      more = Boolean(flags & 0x20);
    }
  };
  for (const ch of text) {
    const g = f.map.get(ch.codePointAt(0)!);
    if (g) add(g);
  }
  const newLoca = new Uint8Array((f.count + 1) * 4);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let g = 0; g < f.count; g++) {
    view(newLoca).setUint32(g * 4, size);
    if (!keep.has(g)) continue;
    const part = b.subarray(at(g), at(g + 1));
    const padded = new Uint8Array((part.length + 3) & ~3);
    padded.set(part);
    parts.push(padded);
    size += padded.length;
  }
  view(newLoca).setUint32(f.count * 4, size);
  const newGlyf = new Uint8Array(size);
  parts.reduce((o, p) => (newGlyf.set(p, o), o + p.length), 0);
  const newHead = b.slice(f.head, f.head + f.need("head").length);
  view(newHead).setInt16(50, 1);
  view(newHead).setUint32(8, 0);

  // Layout and naming tables aren't used inside a PDF.
  const out: Array<[string, Uint8Array]> = ["OS/2", "cmap", "cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "post", "prep"]
    .filter((tag) => f.t.has(tag))
    .map((tag) => {
      const x = f.need(tag);
      return [tag, tag === "glyf" ? newGlyf : tag === "loca" ? newLoca : tag === "head" ? newHead : b.slice(x.offset, x.offset + x.length)];
    });
  return assemble(out);
}

function checksum(b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0;
  return sum;
}

function assemble(list: Array<[string, Uint8Array]>): Uint8Array {
  const n = list.length;
  const pow = Math.floor(Math.log2(n));
  const file = new Uint8Array(12 + n * 16 + list.reduce((s, [, x]) => s + ((x.length + 3) & ~3), 0));
  const d = view(file);
  d.setUint32(0, 0x00010000);
  d.setUint16(4, n);
  d.setUint16(6, 2 ** pow * 16);
  d.setUint16(8, pow);
  d.setUint16(10, n * 16 - 2 ** pow * 16);
  let at = 12 + n * 16;
  let head = 0;
  list.forEach(([tag, x], i) => {
    const p = 12 + i * 16;
    for (let k = 0; k < 4; k++) file[p + k] = tag.charCodeAt(k);
    d.setUint32(p + 4, checksum(x));
    d.setUint32(p + 8, at);
    d.setUint32(p + 12, x.length);
    if (tag === "head") head = at;
    file.set(x, at);
    at += (x.length + 3) & ~3;
  });
  d.setUint32(head + 8, (0xb1b0afba - checksum(file)) >>> 0);
  return file;
}

/** The reader pdf-lib asks for through `registerFontkit`. */
export const ttfReader = {
  create(b: Uint8Array) {
    const f = open(b);
    const { d } = f;
    const os2 = f.need("OS/2").offset;
    const modern = d.getUint16(os2) >= 2;
    const glyph = (c: number): Glyph => {
      const id = f.map.get(c) ?? 0;
      return { id, advanceWidth: f.width(id), codePoints: [c] };
    };
    return {
      postscriptName: "ArcBrandFont",
      unitsPerEm: d.getUint16(f.head + 18),
      bbox: { minX: d.getInt16(f.head + 36), minY: d.getInt16(f.head + 38), maxX: d.getInt16(f.head + 40), maxY: d.getInt16(f.head + 42) },
      ascent: d.getInt16(f.hhea + 4),
      descent: d.getInt16(f.hhea + 6),
      italicAngle: 0,
      xHeight: modern ? d.getInt16(os2 + 86) : 0,
      capHeight: modern ? d.getInt16(os2 + 88) : 0,
      "OS/2": { sFamilyClass: d.getInt16(os2 + 30) },
      post: { isFixedPitch: false },
      head: { macStyle: { italic: false } },
      characterSet: [...f.map.keys()],
      hasGlyphForCodePoint: (c: number) => f.map.has(c),
      glyphForCodePoint: glyph,
      layout: (text: string) => ({ glyphs: [...text].map((ch) => glyph(ch.codePointAt(0)!)) }),
    };
  },
};
