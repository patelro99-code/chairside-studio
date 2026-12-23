import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

process.env.FONTCONFIG_PATH = join(process.cwd(), "fonts");
vi.mock("@/lib/content/context", () => ({ buildRenderContext: vi.fn(), dataUrl: vi.fn() }));

const saved: { public_phone: string | null } = { public_phone: "01234 567890" };
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: saved }) }) }) }) }) }));
vi.mock("@/lib/kb/pipeline", () => ({ searchKnowledgeBase: async () => [] }));
vi.mock("@/lib/ai-spend", () => ({ spend: vi.fn() }));

const item = { status: "approved", approved_at: "2026-12-23T10:00:00Z", paper_size: "A4", body: { title: "A" } } as never;

describe("exports", () => {
  it("AP4-05: a patient piece with no treatment has no label; colleagues keep theirs", async () => {
    const { kickerFor } = await import("@/lib/content/output");
    expect(kickerFor({ category: null, audience: "patients" })).toBeNull();
    expect(kickerFor({ category: null, audience: "referring_dentists" })).toBe("For colleagues");
    expect(kickerFor({ category: "implants", audience: "patients" })).toBe("Dental implants");
  });

  it("AP1-10: an approved leaflet says when, and which version; a draft says nothing", async () => {
    const { approvedNote } = await import("@/lib/content/output");
    expect(approvedNote(item)).toMatch(/^Approved December 2026 · Version [0-9a-f]{6}$/);
    expect(approvedNote({ ...(item as object), body: { title: "B" } } as never)).not.toBe(approvedNote(item));
    expect(approvedNote({ ...(item as object), status: "draft" } as never)).toBeNull();
  });

  it("AP4-10: every font on offer is really drawn, not swapped for another", async () => {
    const { framePng } = await import("@/lib/content/output");
    const { FONT_CHOICES } = await import("@/lib/brand/profile");
    const { printFonts } = await import("@/lib/content/fonts");
    const draw = async (family: string, weight: number) =>
      (await framePng(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="120"><rect width="900" height="120" fill="#fff"/><text x="10" y="80" font-size="60" font-weight="${weight}" font-family="${family}">Healthy gums, 0123</text></svg>`)).toString("base64");
    for (const weight of [400, 800]) {
      const seen = new Set([await draw("No Such Font, sans-serif", weight), await draw("No Such Font, serif", weight)]);
      for (const f of FONT_CHOICES) {
        const png = await draw(`${f}, sans-serif`, weight);
        expect(seen.has(png), `${f} ${weight}`).toBe(false);
        seen.add(png);
      }
    }
    for (const f of FONT_CHOICES) expect((await printFonts({ heading_font: f, body_font: f })).body.length).toBeGreaterThan(10_000);
    expect((await printFonts({ heading_font: "Playfair Display", body_font: "Roboto" })).heading.length).toBeGreaterThan(10_000);
  });

  it("AP4-03: the practice's saved number goes into the draft; a missing one is marked", async () => {
    const { draftBody } = await import("@/lib/content/generate");
    const ask = { format: "story" as const, topic: "Teeth whitening", audience: "patients" as const, practiceName: "R", voice: {}, seed: "1", practiceId: "p" };
    expect((await draftBody(ask)).body.caption).toContain("Call us on 01234 567890 to ask about teeth whitening.");
    saved.public_phone = null;
    expect((await draftBody(ask)).body.caption).toContain("[add your phone number]");
    expect((await draftBody({ ...ask, format: "leaflet", topic: "Dental implants" })).body.sections.map((x) => x.heading)).toContain("Risks and limitations");
  });
});
