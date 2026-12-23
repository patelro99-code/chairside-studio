import { describe, expect, it } from "vitest";
import {
  AESTHETICS, FORMATS, framesFor, generalPrompt, isDocumentFormat, libraryDraft, LIBRARY, renderFrameSet, resolveTheme, tooLongFor,
  type Aesthetic, type Category, type ContentFormat, type Frame,
} from "../src";
import { brand } from "./fixtures";

const PHONE = "01234 567890";
const formats = Object.keys(FORMATS) as ContentFormat[];
const treatments: Category[] = ["implants", "bonding", "whitening", "hygiene", "orthodontics"];
const lib = (format: ContentFormat, category: Category, seed: string, topic?: string, phone: string | null = PHONE) => libraryDraft({ format, category, practiceName: "Riverside Dental", seed, phone, topic });
const angleOf = (c: Category, title: string) => LIBRARY[c].angles.findIndex((a) => a.headlines.includes(title));

describe("captions stay balanced", () => {
  it.each(treatments)("%s: one line on who it suits or other options, and one limit, over 400 seeds", (c) => {
    const { suits, angles, label, sections } = LIBRARY[c];
    const limits = angles.flatMap((a) => a.facts).filter((f) => f.limit).map((f) => f.text);
    // Nothing new: each line is already a fact or part of a section.
    const wording = [...angles.flatMap((a) => a.facts.map((f) => f.text)), ...sections.map((s) => s.body)].join(" ");
    for (const s of suits!) expect(wording).toContain(s);
    const captioned = formats.filter((f) => FORMATS[f].captionLimit);
    for (const format of captioned) for (const phone of [PHONE, "+44 (0)20 7946 0000", null]) for (const topic of [undefined, `${label}: what to expect`, `Looking after ${label}`]) for (let i = 0; i < 400; i++) {
      const { caption, callToAction } = lib(format, c, `s${i}`, topic, phone);
      const at = `${format}/${topic}/${i}: ${caption}`;
      expect(suits!.filter((s) => caption.includes(s)).length, at).toBe(1);
      expect(limits.some((l) => caption.includes(l)), at).toBe(true);
      expect(caption.endsWith(callToAction), at).toBe(true);
      expect(caption.length, at).toBeLessThanOrEqual(FORMATS[format].captionLimit);
    }
  });
  it("AI-written captions are asked for the same two lines", () => {
    expect(generalPrompt({ format: "social_post", topic: "Implants", practiceName: "R" }).system).toMatch(/caption about a treatment always has one line on a risk or limit, and one on who it suits/);
  });
});

describe("closing line", () => {
  it("invites anyone to ask, even when the piece is about looking after an implant", () => {
    for (const format of formats.filter((f) => f !== "tv_video")) for (const topic of [undefined, "Looking after your implants", "Dental implants: what to expect"]) for (let i = 0; i < 100; i++) {
      const cta = lib(format, "implants", `${i}`, topic).callToAction;
      expect(cta).toBe(format === "leaflet" ? `Speak to reception, or call us on ${PHONE}, to ask about dental implants.` : `Call us on ${PHONE} to ask about dental implants.`);
    }
  });
});

describe("the subject follows the request", () => {
  it.each([
    ["implants", "Dental implants: what to expect", 0], ["implants", "Is a dental implant right for me?", 0], ["implants", "Replacing a missing tooth", 0], ["implants", "Full-arch implant bridges: what to expect", 0],
    ["implants", "Looking after your implants", 1], ["implants", "Caring for your new implant: what to expect", 1],
    ["bonding", "Composite bonding: what to expect", 0], ["bonding", "Repairing chipped teeth with bonding", 1],
    ["whitening", "Teeth whitening: how it works", 0], ["whitening", "Why whitening starts with a check-up", 1],
    ["hygiene", "Healthy gums, healthy smile", 0], ["orthodontics", "Clear aligner treatment: how it works", 0], ["orthodontics", "Why retainers matter", 1],
  ] as Array<[Category, string, number]>)("%s: “%s”", (c, topic, want) => {
    for (const format of formats) for (let i = 0; i < 200; i++) expect(angleOf(c, lib(format, c, `${i}`, topic).title), `${format}/${i}`).toBe(want);
  });
  it("uses the library's own headline when the request says the same thing", () => {
    for (let i = 0; i < 100; i++) expect(lib("story", "bonding", `${i}`, "Bonding: what to expect").title).toBe("Bonding: what to expect");
  });
  it("still varies when the request names no subject", () => {
    expect(new Set(Array.from({ length: 60 }, (_, i) => angleOf("implants", lib("social_post", "implants", `${i}`, "Dental implants").title))).size).toBe(2);
  });
});

describe("one headline size and place across a story or loop", () => {
  const theme = resolveTheme(brand, null, false);
  const img = "data:image/png;base64,AA";
  const sets = (["story", "tv_video", "carousel", "reel"] as const).flatMap((format) => treatments.flatMap((c) => [0, 1, 2, 3].map((i) => ({ format, frames: framesFor(format, lib(format, c, `${i}`)) }))));
  const long: Frame[] = [{ heading: "Short", body: "Few words." }, { heading: "Is orthodontic treatment for adults too? Here is what you can expect from it", body: "Teeth can feel tender when you change aligners, speech may be affected for a few days, and results depend on wearing the aligners as directed. ".repeat(2).trim() }, { heading: "Next step", body: "Call us." }];
  const words = (s: string) => s.replace(/\s+/g, " ").trim();
  const read = (svg: string) => [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)" text-anchor="(?:start|middle)" font-size="([\d.]+)"([^>]*)>([^<]*)<\/text>/g)].map((m) => ({ y: +m[1], size: +m[2], heading: / font-weight="(?:800|500)"/.test(m[3]), text: m[4].replace(/&apos;/g, "'").replace(/&amp;/g, "&") }));

  it.each(["no photo", "photos", "one photo", "QR code"])("%s: every style, every word kept", (kind) => {
    for (const { format, frames } of [...sets, { format: "tv_video" as const, frames: long }, { format: "story" as const, frames: long }]) for (const aesthetic of Object.keys(AESTHETICS) as Aesthetic[]) {
      const photo = (i: number) => kind === "photos" || (kind === "one photo" && i === 0);
      // A frame too long to be approved shrinks on its own and doesn't drag the others down with it.
      if (frames.some((f, i) => tooLongFor(f, { format, aesthetic, hasImage: photo(i), hasQr: kind === "QR code" && i === frames.length - 1 }).length)) {
        expect(frames).toBe(long);
        continue;
      }
      const svgs = renderFrameSet(frames, (i) => ({ format, theme, aesthetic, practiceName: "R", disclosure: "R", index: i, total: frames.length, imageHref: photo(i) ? img : null, qrSvgInner: kind === "QR code" && i === frames.length - 1 ? '<svg viewBox="0 0 33 33"></svg>' : null }));
      const drawn = svgs.map(read);
      const first = drawn.map((d) => d.find((t) => t.heading)!);
      expect(new Set(first.map((t) => t.size)).size, `${format}/${aesthetic}`).toBe(1);
      const samePlace = first.filter((_, i) => format === "tv_video" || photo(i) === photo(1));
      expect(new Set(samePlace.map((t) => Math.round(t.y))).size, `${format}/${aesthetic}`).toBe(1);
      drawn.forEach((d, i) => {
        expect(words(d.map((t) => t.text).join(" "))).toContain(words(`${frames[i].heading} ${frames[i].body}`));
        expect(Math.max(...d.map((t) => t.y))).toBeLessThan(FORMATS[format].height * 0.93);
      });
    }
  });
  it("covers every kind of picture set", () => expect(sets.every((s) => s.frames.length > 1 && !isDocumentFormat(s.format))).toBe(true));
});
