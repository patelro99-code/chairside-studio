import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** WCAG 2.2 AA for the colour tokens: 4.5:1 for text, 3:1 for the edges of controls and the focus ring. */
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const token = (name: string) => {
  const m = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(css);
  if (!m) throw new Error(`No colour token called ${name}`);
  return m[1];
};
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const GROUNDS = { white: "#ffffff", ...Object.fromEntries(["enamel", "surface", "parchment", "brand-soft", "ok-soft", "warn-soft", "bad-soft"].map((n) => [n, token(n)])) };

describe("contrast", () => {
  it.each(Object.entries(GROUNDS))("text, control edges and the focus ring are clear on %s", (_, ground) => {
    for (const t of ["ink", "slate", "gold-deep"]) expect(contrast(token(t), ground), t).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("control"), ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(token("ink"), ground)).toBeGreaterThanOrEqual(3);
  });
  it("status words are clear on their own tint", () => {
    for (const t of ["ok", "warn", "bad"]) expect(contrast(token(t), token(`${t}-soft`)), t).toBeGreaterThanOrEqual(4.5);
  });
  it("gold and control edges are clear on navy", () => {
    expect(contrast(token("accent"), token("ink"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("control"), token("ink"))).toBeGreaterThanOrEqual(3);
  });
  it("the ring is navy on light, gold in dark panels, and shown on the label of hidden inputs", () => {
    expect(css).toMatch(/:root \{\s*--focus-ring: var\(--color-ink\)/);
    expect(css).toMatch(/\.bg-ink[^{]*> \* \{\s*--focus-ring: var\(--color-accent\)/);
    expect(css).toMatch(/:focus-visible \{\s*outline: 2px solid var\(--focus-ring\)/);
    expect(css).toMatch(/label:has\(> input\.sr-only:focus-visible\) \{\s*outline: 2px/);
  });
});
