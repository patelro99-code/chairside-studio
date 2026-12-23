import { inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFDict, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  AESTHETICS, CATEGORIES, checkCompliance, contactLine, draftText, everydayDraft, extractiveDraft, FORMATS, framesFor, IMPLANT_RISKS, isDocumentFormat, landingPageDraft, libraryDraft, LIBRARY, lineWidth,
  PHONE_MISSING, planKit, PRINT_SIZES, renderFrameSvg, renderLeafletPdf, resolveTheme, screenSeconds, shapeForKit, tooLongFor, withFitCheck, withImplantRisks, wrap,
  type Aesthetic, type Category, type ComplianceContext, type ContentFormat,
} from "../src";
import { brand } from "./fixtures";

const PHONE = "01234 567890";
const formats = Object.keys(FORMATS) as ContentFormat[];
const visual = formats.filter((f) => !isDocumentFormat(f));
const looks = Object.keys(AESTHETICS) as Aesthetic[];
const theme = resolveTheme(brand, null, false);
const treatments: Category[] = ["implants", "bonding", "whitening", "hygiene", "orthodontics"];
const ctx: ComplianceContext = { region: "uk", practiceName: "Riverside Dental", nhsStatus: "mixed", clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: true, mentionsPrice: false, enforcement: "signoff" };
const lib = (format: ContentFormat, category: Category, seed: string, more: { topic?: string; phone?: string | null } = {}) => libraryDraft({ format, category, practiceName: "Riverside Dental", seed, phone: PHONE, ...more });
const limitsOf = (c: Category) => LIBRARY[c].angles.flatMap((a) => a.facts).filter((f) => f.limit).map((f) => f.text);

describe("AP4-01: a risk or limit is always kept", () => {
  it.each(treatments)("%s: frames and caption, over 400 seeds in every format", (c) => {
    const limits = limitsOf(c);
    const has = (s: string) => limits.some((l) => s.includes(l));
    for (const format of formats) {
      for (let i = 0; i < 400; i++) {
        const d = lib(format, c, `s${i}`);
        if (d.frames.length > 1) expect(has(d.frames.map((f) => f.body).join(" ")), `${format}/${i} frames`).toBe(true);
        if (FORMATS[format].captionLimit) expect(has(d.caption), `${format}/${i} caption`).toBe(true);
        expect(d.caption.length).toBeLessThanOrEqual(FORMATS[format].captionLimit);
        if (d.frames.length) expect(d.frames.length).toBeLessThanOrEqual(FORMATS[format].frames!.max);
      }
    }
  });
  it("whitening says both that teeth can be sensitive and that crowns stay the same colour", () => {
    for (let i = 0; i < 200; i++) expect(lib("story", "whitening", `${i}`).frames.map((f) => f.body).join(" ")).toMatch(/sensitivity[\s\S]*crowns, fillings and bonding won't change colour/);
  });
  it("a kit story keeps both the risks and the next step", () => {
    const d = planKit({ caseType: "bonding", paired: true }).find((x) => x.format === "story")!;
    const s = shapeForKit(lib("story", "bonding", "k"), d, "bonding");
    expect(s.frames).toHaveLength(5);
    expect(s.frames.slice(-2).map((f) => f.heading)).toEqual(["Is it right for you?", "Next step"]);
  });
});

describe("AP4-02: the body stays on the headline's subject", () => {
  it("every fact and answer belongs to the same subject as the headline, over many seeds", () => {
    for (const c of CATEGORIES) for (const format of formats) for (let i = 0; i < 150; i++) {
      const d = lib(format, c, `t${i}`);
      const angle = LIBRARY[c].angles.find((a) => a.headlines.includes(d.title) && a.hooks.some((h) => h.text === d.hook));
      expect(angle, `${c}: ${d.title} / ${d.hook}`).toBeTruthy();
      const own = angle!.facts.map((f) => f.text);
      for (const f of d.frames.slice(1, -1)) expect(own).toContain(f.body);
      if (!isDocumentFormat(format)) expect(d.sections[0].heading).toBe(angle!.hooks.find((h) => h.text === d.hook)!.section);
    }
  });
  it("asking about implant care gives care, and every named answer exists", () => {
    for (let i = 0; i < 100; i++) {
      const d = lib("tv_video", "implants", `${i}`, { topic: "Looking after your implants" });
      expect(d.frames[0].body).toBe("Implants need daily care too.");
      expect(draftText(d)).not.toMatch(/3D scan|three to six months|consultation/);
      expect(d.frames.at(-1)!.body).toBe("Ask at reception if you have a question about your implant.");
    }
    for (const c of CATEGORIES) for (const a of LIBRARY[c].angles) for (const h of a.hooks) expect(LIBRARY[c].sections.map((s) => s.heading)).toContain(h.section);
  });
});

describe("AP1-02 and AP1-05: the implant leaflet", () => {
  it("keeps the treatment page's risks, in a fixed order", () => {
    expect(landingPageDraft({ treatment: "implants", practiceName: "R", nhsStatus: "mixed" }).sections.map((s) => s.body)).toContain(IMPLANT_RISKS);
    for (let i = 0; i < 50; i++) {
      const d = lib("leaflet", "implants", `${i}`);
      expect(d.sections.map((s) => s.heading)).toEqual(["What is an implant?", "Is it right for me?", "How long does it take?", "Risks and limitations", "Looking after it", "Next step"]);
      expect(d.sections[3].body).toBe(IMPLANT_RISKS);
      expect(withImplantRisks(d)).toBe(d);
    }
  });
  it("is added to a leaflet written another way, before the next step", () => {
    const d = lib("leaflet", "implants", "x");
    const without = { ...d, sections: [{ heading: "In brief", body: "Text." }, d.sections.at(-1)!] };
    expect(withImplantRisks(without).sections.map((s) => s.heading)).toEqual(["In brief", "Risks and limitations", "Next step"]);
  });
});

describe("AP2-06: rewordings of banned claims", () => {
  const check = (t: string) => checkCompliance(t, ctx);
  it.each([
    "Anti-wrinkle treatments now available at our practice.", "Book our wrinkle relaxing injections.", "Wrinkle-relaxing treatment in town.", "Ask about wrinkle relaxers.", "Antiwrinkle injections here.", "Anti wrinkle jabs on Fridays.",
    "Injections for wrinkles, by appointment.", "Injections to smooth forehead wrinkles.", "Our wrinkle treatments start in May.", "Dysport is here.",
  ])("medicine, always a clinician: %s", (t) => {
    expect(check(t)).toMatchObject({ rating: "red" });
    expect(check(t).findings.map((f) => f.rule)).toContain("uk.pom");
    expect(check(t).signoff).toContain("clinical_claim");
  });
  it.each(["Specialists in dental implants.", "Specialist in dental implants.", "We are specialists in cosmetic dentistry.", "Our implant specialists.", "Smile specialists.", "Consultants in dental implants."])("specialist: %s", (t) => expect(check(t).findings.map((f) => f.rule)).toContain("uk.specialist"));
  it.each(["We are the number 1 choice in town.", "Your number 1 dentist.", "The #1 practice for families.", "Voted number 1.", "We're number 1!", "Number one for smiles.", "The No. 1 clinic."])("superlative: %s", (t) => expect(check(t).findings.map((f) => f.rule)).toContain("uk.superlative"));
  it.each([
    "Sugar is the number 1 cause of tooth decay.", "Find us at number 1 High Street.", "Question number 1: how often should I brush?", "Use car park number 1.", "Call us on 01234 567890.", "Our uniforms never wrinkle.", "Smiling gives you laughter lines and wrinkles.",
    "We may refer you to a specialist.", "She is on the GDC specialist list for orthodontics.", "A consultation comes first.", "Number 10 is the blue door.", "Say hello to our team.",
  ])("innocent, stays green: %s", (t) => expect(check(t).rating).toBe("green"));
});

const drawn = (svg: string, size?: number) => [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" text-anchor="(start|middle)" font-size="([\d.]+)"([^>]*)>([^<]*)<\/text>/g)].map((m) => ({ x: +m[1], y: +m[2], size: +m[4], bold: /font-weight/.test(m[5]), text: m[6].replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"') })).filter((t) => !size || t.size === size);
const words = (s: string) => s.replace(/\s+/g, " ").trim();
const base = { theme, practiceName: "Riverside Dental", disclosure: "Riverside Dental · NHS & private · Dr A Example GDC 123456" };

describe("AP2-01: no words are cut from a design", () => {
  const lines = CATEGORIES.flatMap((c) => [
    ...LIBRARY[c].angles.flatMap((a) => [...a.headlines, ...a.hooks.map((h) => h.text), ...a.facts.map((f) => f.heading)]).map((heading) => ({ heading, body: LIBRARY[c].sections[0].body })),
    ...LIBRARY[c].angles.flatMap((a) => a.facts).map((f) => ({ heading: f.heading, body: f.text })),
    ...LIBRARY[c].sections.filter((s) => !s.leafletOnly).map((s) => ({ heading: LIBRARY[c].angles[0].hooks[0].text, body: s.body })),
  ]);
  const shows = (frame: { heading: string; body: string }, format: ContentFormat, aesthetic: Aesthetic, extra: object) => {
    const svg = renderFrameSvg(frame, { ...base, format, aesthetic, ...extra });
    const text = drawn(svg).map((t) => t.text).join(" ");
    expect(text, `${format}/${aesthetic}`).toContain(`${words(frame.heading)} ${words(frame.body)}`.trim());
    expect(svg).not.toContain("…");
  };
  it.each(visual)("%s: every library line, in every style, with and without a photo", (format) => {
    for (const aesthetic of looks) for (const l of lines) for (const img of [false, true]) {
      shows(l, format, aesthetic, img ? { imageHref: "data:image/png;base64,AA" } : {});
      expect(tooLongFor(l, { format, aesthetic, hasImage: img }), `${format}/${aesthetic}/${img}: ${l.heading} | ${l.body}`).toEqual([]);
    }
  });
  it.each(visual)("%s: real drafts, and lines stay inside the page and above the footer", (format) => {
    for (const c of CATEGORIES) for (let i = 0; i < 6; i++) for (const aesthetic of looks) for (const f of framesFor(format, lib(format, c, `${i}`))) {
      const svg = renderFrameSvg(f, { ...base, format, aesthetic });
      for (const t of drawn(svg)) {
        const w = lineWidth(t.text, t.bold) * t.size;
        if (/text-anchor="start"/.test(svg)) expect(t.x + (aesthetic === "luxury_minimalist" ? 0 : w)).toBeLessThanOrEqual(FORMATS[format].width);
        expect(t.y).toBeLessThan(FORMATS[format].height * 0.93);
      }
    }
  });
  it("words that can't fit are still drawn in full, and approval is stopped with a plain reason", () => {
    const long = { heading: "Too much ".repeat(18).trim(), body: "This sentence goes on. ".repeat(50).trim() };
    shows(long, "social_post", "modern_editorial", {});
    const r = withFitCheck(checkCompliance("Hello", ctx), tooLongFor(long, { format: "social_post", aesthetic: "modern_editorial", hasImage: true }));
    expect(r).toMatchObject({ passed: false, summary: "The headline is too long for this design. Shorten it." });
    expect(withFitCheck(checkCompliance("Hello", ctx), []).passed).toBe(true);
  });
});

describe("kit designs", () => {
  it("every frame of every kit fits, with a photo", () => {
    for (const caseType of ["bonding", "full_arch", "invisalign", "hygiene"] as const) for (const d of planKit({ caseType, paired: true })) {
      if (isDocumentFormat(d.format)) continue;
      const c = ({ bonding: "bonding", full_arch: "implants", invisalign: "orthodontics", hygiene: "hygiene" } as const)[caseType];
      for (let i = 0; i < 10; i++) for (const f of framesFor(d.format, shapeForKit(lib(d.format, c, `${i}`), d, caseType))) for (const aesthetic of looks)
        expect(tooLongFor(f, { format: d.format, aesthetic, hasImage: true, hasLogo: true }), `${caseType}/${d.format}/${aesthetic}: ${f.heading}`).toEqual([]);
    }
  });
});

describe("AP4-03: how to get in touch", () => {
  it.each(CATEGORIES)("%s: the saved number is in every public draft, and nobody is told 'next visit'", (c) => {
    for (const format of formats) for (let i = 0; i < 40; i++) {
      const d = lib(format, c, `${i}`);
      const text = draftText(d);
      if (format === "tv_video") expect(d.callToAction).toMatch(/^Ask at reception/);
      else expect(text).toContain(PHONE);
      if (FORMATS[format].captionLimit) expect(d.caption.endsWith(d.callToAction)).toBe(true);
      expect(text).not.toMatch(/next (visit|check-up)|next time you're in/i);
      expect(text).not.toContain(PHONE_MISSING);
    }
  });
  it("a phone number is never split over two lines", () => {
    for (const w of ["", "a ", "aa bb ", "one two three four "]) expect(wrap(`${w}Call us on ${PHONE} today`, 20).some((l) => l.includes(PHONE))).toBe(true);
  });
  it("a missing number shows in the draft and in the check, without stopping approval", () => {
    const d = lib("story", "whitening", "1", { phone: null });
    expect(d.frames.at(-1)!.body).toBe(`Call us on ${PHONE_MISSING} to ask about teeth whitening.`);
    const r = checkCompliance(draftText(d), ctx);
    expect(r).toMatchObject({ rating: "green", passed: true });
    expect(r.findings).toMatchObject([{ rule: "all.phone_missing", rating: "green" }]);
  });
  it("posts about the practice and drafts from sources do the same", () => {
    expect(everydayDraft({ format: "story", topic: "Open late", kind: "hours", practiceName: "R", phone: PHONE }).caption).toContain(`Call us on ${PHONE} to book`);
    for (const format of formats) expect(draftText(everydayDraft({ format, topic: "Meet our team", kind: "team", practiceName: "R" }))).not.toMatch(/next time/i);
    expect(extractiveDraft({ format: "social_post", topic: "Implants", audience: "patients", sources: [], voice: {}, practiceName: "R", phone: PHONE }).callToAction).toBe(`Call us on ${PHONE} to find out more.`);
    expect(contactLine({ format: "leaflet", phone: PHONE, reason: "to ask about teeth whitening" })).toBe(`Speak to reception, or call us on ${PHONE}, to ask about teeth whitening.`);
  });
});

describe("the look of the designs", () => {
  it("AP4-06: no empty square; an uploaded logo goes top right, clear of the photo", () => {
    for (const format of visual) for (const aesthetic of looks) for (const imageHref of [null, "data:image/png;base64,AA"]) {
      const o = { ...base, format, aesthetic, imageHref };
      expect(renderFrameSvg({ heading: "A", body: "B" }, o)).not.toMatch(/fill="none" stroke="[^"]+" stroke-width="3"/);
      const svg = renderFrameSvg({ heading: "A", body: "B" }, { ...o, logoHref: "data:image/png;base64,LOGO" });
      const m = /data-role="logo"[^>]* x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
      expect(+m[1]).toBeGreaterThan(FORMATS[format].width / 2);
      const photo = /data-role="photo-area" data-box="([\d.,]+)"/.exec(svg);
      if (photo) expect(+m[2] + +m[4]).toBeLessThanOrEqual(+photo[1].split(",")[1]);
    }
  });
  it("AP4-12: every slide heading says what the slide is about", () => {
    for (const c of CATEGORIES) for (let i = 0; i < 40; i++) for (const f of lib("story", c, `${i}`).frames) expect(["Good to know", "The facts", "Did you know?", "Top tip"]).not.toContain(f.heading);
  });
  it("AP4-09: the waiting-room screen has large words, more time, and room for the QR code", () => {
    for (const c of CATEGORIES) for (let i = 0; i < 20; i++) {
      const d = lib("tv_video", c, `${i}`);
      for (const f of d.frames) {
        expect(f.seconds).toBeGreaterThanOrEqual(7);
        expect(f.seconds).toBe(screenSeconds(f));
        const t = drawn(renderFrameSvg(f, { ...base, format: "tv_video" })).filter((x) => x.size > 40);
        expect(Math.max(...t.map((x) => x.size))).toBeGreaterThanOrEqual(95);
        expect(Math.min(...t.map((x) => x.size))).toBeGreaterThanOrEqual(63);
      }
    }
    expect(renderFrameSvg({ heading: "A", body: "B" }, { ...base, format: "tv_video" })).toMatch(/data-role="compliance">.*font-size="40"/);
  });
  it("words never reach the QR code", () => {
    const frame = { heading: "Life with a dental implant", body: "Healing usually takes three to six months while the bone bonds to the implant. Scan to see if implants could suit you." };
    for (const aesthetic of looks) for (const imageHref of [null, "data:image/png;base64,AA"]) {
      const svg = renderFrameSvg(frame, { ...base, format: "tv_video", aesthetic, imageHref, qrSvgInner: '<svg viewBox="0 0 33 33"></svg>' });
      const label = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>SCAN/.exec(svg)!;
      for (const t of drawn(svg).filter((x) => x.size > 40)) {
        const beside = t.x + lineWidth(t.text, t.bold) * t.size <= +label[1] - 108 - 12;
        expect(beside || t.y + t.size * 0.3 < +label[2] - 20, `${aesthetic}: ${t.text}`).toBe(true);
      }
    }
  });
  it("AP4-04: a team post without a photo doesn't point at people who aren't there", () => {
    const p = { format: "social_post" as const, topic: "Meet our reception team", kind: "team" as const, practiceName: "R" };
    expect(draftText(everydayDraft(p))).toContain("Our reception team is here to help, from your first phone call to the moment you leave.");
    expect(draftText(everydayDraft(p))).not.toContain("These are the people");
    expect(draftText(everydayDraft({ ...p, hasPhoto: true }))).toContain("These are the people");
  });
});

describe("the printed leaflet", () => {
  const dir = new URL("../../../apps/web/fonts/", import.meta.url);
  const font = (n: string) => new Uint8Array(readFileSync(new URL(n, dir)));
  const fonts = { heading: font("Inter-Bold.ttf"), body: font("Inter-Regular.ttf") };
  const make = async (paper: "A4" | "A5" | "LETTER", o: object = {}) => PDFDocument.load(await renderLeafletPdf(lib("leaflet", "implants", "1"), { ...base, paper, fonts, ...o }));
  const objects = (d: PDFDocument) => d.context.enumerateIndirectObjects().map(([, x]) => x);
  const sizes = (d: PDFDocument) => objects(d).filter((x): x is PDFRawStream => x instanceof PDFRawStream).flatMap((s) => {
    try { return [...inflateSync(s.contents).toString("latin1").matchAll(/ ([\d.]+) Tf/g)].map((m) => +m[1]); } catch { return []; }
  });

  it("AP1-04: words are 12 pt or more, the footer 11, and an A4 implant leaflet still fits one side with a QR code", async () => {
    const qrPng = await (await import("qrcode")).default.toBuffer("https://x.test/l/abc", { type: "png" });
    for (const paper of ["A4", "A5", "LETTER"] as const) {
      const d = await make(paper, { qrPng, approvedNote: "Approved December 2026 · Version 3f9a1c" });
      expect(PRINT_SIZES[paper].body).toBeGreaterThanOrEqual(12);
      expect(Math.min(...sizes(d))).toBeGreaterThanOrEqual(11);
      if (paper === "A4") expect(d.getPageCount()).toBe(1);
      if (paper === "A5") expect(d.getPageCount()).toBeLessThanOrEqual(2);
    }
  });
  it("AP1-06: every font is embedded, with only the letters used", async () => {
    for (const family of ["Inter", "DMSans", "Poppins", "Lora", "CormorantGaramond"]) {
      const d = await make("A4", { fonts: { heading: font(`${family}-Bold.ttf`), body: font(`${family}-Regular.ttf`) } });
      const found = objects(d).filter((x): x is PDFDict => x instanceof PDFDict && x.get(PDFName.of("Type")) === PDFName.of("Font") && !x.has(PDFName.of("DescendantFonts")));
      expect(found).toHaveLength(2);
      for (const f of found) expect(d.context.lookup(f.get(PDFName.of("FontDescriptor")), PDFDict).has(PDFName.of("FontFile2")), family).toBe(true);
      expect((await d.save()).length, family).toBeLessThan(90_000);
    }
  });
});
