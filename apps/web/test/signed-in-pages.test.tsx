import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Whole signed-in pages, drawn with made-up rows: nothing here connects to a database. */
const rows = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, role: "owner", notice: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), redirect: () => {}, notFound: () => { throw new Error("404"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/practice", () => ({ requirePractice: async () => ({ userId: "u1", role: rows.role, practice: { id: "p", name: "Riverside", region: "uk", nhs_status: "private" } }), requirePracticeRole: async () => ({}), ROLE_LABEL: { owner: "Practice owner", clinician: "Clinician", marketing: "Marketing staff" } }));
vi.mock("@/lib/billing", () => ({ workspaceFlags: async () => ({ pro: false, access: "full" }) }));
vi.mock("@/lib/cases", () => ({ casesAwaitingConsent: async () => [] }));
vi.mock("@/lib/notices", () => ({ loadNotice: async () => ({ rating: "green", passed: true, findings: [], signoff: [], disclosures: ["Riverside"], fingerprint: "a".repeat(64), region: "uk", declaration: { id: 1, label: "Sign", body: "", draft: false }, locked: null, signed: null, ...rows.notice }) }));
const client = () => ({
  from: (t: string) => {
    const tests: Array<(r: Record<string, unknown>) => boolean> = [];
    const got = () => (rows.tables[t] ?? []).filter((r) => tests.every((f) => f(r as Record<string, unknown>)));
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit"]) q[m] = () => q;
    q.eq = (k: string, v: unknown) => { tests.push((r) => !(k in r) || r[k] === v); return q; };
    q.neq = (k: string, v: unknown) => { tests.push((r) => r[k] !== v); return q; };
    q.is = (k: string, v: unknown) => { tests.push((r) => (r[k] ?? null) === v); return q; };
    q.in = (k: string, v: unknown[]) => { tests.push((r) => v.includes(r[k])); return q; };
    q.single = q.maybeSingle = async () => ({ data: got()[0] ?? null });
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: got(), count: got().length }).then(ok);
    return q;
  },
  rpc: async () => ({ data: null, error: null }),
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));

import ItemPage from "@/app/app/[practiceId]/content/[itemId]/page";
import ContentList from "@/app/app/[practiceId]/content/page";
import StudioHome from "@/app/studio/[practiceId]/page";

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, practice_id: "p", kit_id: null, format: "social_post", topic: `Design ${id}`, status: "draft", engine: "library", category: null, compliance_passed: true, rating: "green", citations: [], short_link_id: null, media_asset_ids: [], created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:00Z", approved_at: null, approved_by: null, approved_via: null, override_theme: false, theme_override: null,
  compliance: { rating: "green", signoff: [], findings: [], disclosures: ["Riverside"] },
  body: { title: "T", hook: "Headline words", caption: "Caption words", hashtags: ["#a"], altText: "", frames: [], sections: [{ heading: "", body: "Drawn words" }], callToAction: "" }, ...over,
});
const home = async () => html(await StudioHome({ params: Promise.resolve({ practiceId: "p" }), searchParams: Promise.resolve({}) }));
const page = async () => html(await ItemPage({ params: Promise.resolve({ practiceId: "p", itemId: "1" }) }));

beforeEach(() => {
  rows.role = "owner";
  rows.notice = {};
  rows.tables = { practice_brand_profiles: [{ practice_id: "p", color_primary: "#111111", color_accent: "#222222", color_surface: "#ffffff", color_text: "#000000" }], profiles: [{ id: "u1", full_name: "Olive Owner" }], practice_members: [{ practice_id: "p", user_id: "u1", role: "owner" }], practice_clinicians: [{ active: true, registration_number: "123456" }] };
});

describe("home", () => {
  it("counts and lists a waiting red draft instead of saying all is done", async () => {
    rows.tables.content_items = [item("1"), item("2", { rating: "red", compliance: { rating: "red" } })];
    const m = await home();
    expect(m).toContain("2 designs need you.");
    expect(m).not.toMatch(/caught up|Nothing waiting/);
    expect(m.indexOf("Dismiss Design 2")).toBeLessThan(m.indexOf("Dismiss Design 1"));
    expect(m).toContain("Draft: red notice");
    expect(m).toContain('aria-label="Edit Design 2, social post"');
    // Review comes first and looks like the main button; Dismiss is the quiet one.
    const review = m.match(/<a[^>]*aria-label="Review Design 2, Social post"[^>]*>Review<\/a>/)![0];
    expect(review).toContain('href="/app/p/content/2"');
    expect(review).toContain("bg-ink");
    expect(m.indexOf(review)).toBeLessThan(m.indexOf('aria-label="Dismiss Design 2'));
  });
  it("a new practice is asked to start, and to add a dentist", async () => {
    rows.tables.practice_clinicians = [];
    const m = await home();
    expect(m).toContain("Nothing made yet. Start with your first post.");
    expect(m).toContain("add a dentist and their GDC number");
    expect(m).not.toMatch(/caught up|every design carries/);
  });
  it("says all caught up when everything is approved", async () => {
    rows.tables.content_items = [item("1", { status: "approved" })];
    expect(await home()).toContain("You&#x27;re all caught up.");
  });
});

describe("one design", () => {
  it("draft: words are on the page and Approve is offered after them", async () => {
    rows.tables.content_items = [item("1")];
    const m = await page();
    // Said once, as text. The picture is only named (round 2).
    expect(m).toContain('alt="Design 1, the picture"');
    const preview = m.slice(m.indexOf(">Preview</h2>"), m.indexOf(">Caption</h2>"));
    expect(preview.match(/Headline words/g)).toHaveLength(1);
    expect(preview.match(/Drawn words/g)).toHaveLength(1);
    expect(m.indexOf(">Approve</button>")).toBeGreaterThan(m.indexOf("Caption words"));
    expect(m).toContain("This checks advertising wording only. Please check the clinical facts.");
    expect(m).not.toMatch(/Copy caption|Download picture/);
  });
  const strip = (m: string) => m.match(/<div role="group" aria-label="Where this stands"[\s\S]*?<\/div>/)![0];
  const found = (n: number, rating: string) => Array.from({ length: n }, (_, i) => ({ rating, rule: `r${i}`, severity: "warn", message: `Reason ${i}`, stale: false }));
  it("says where it stands under the title, before the preview", async () => {
    rows.tables.content_items = [item("1")];
    const cases: Array<[Record<string, unknown>, string[]]> = [
      [{}, ["No advertising notices", "owner, clinician or marketing"]],
      [{ signoff: ["clinical_claim"] }, ["No advertising notices", "Who can approve: owner or clinician"]],
      [{ rating: "amber", findings: found(2, "amber") }, ["Amber notice: edit it or get it signed first", "2 notices", "Read the notices"]],
      [{ rating: "red", findings: found(1, "red") }, ["Red notice: cannot be approved yet", "1 notice<", "Read the notice<"]],
      [{ rating: "green", passed: false, findings: found(1, "red") }, ["Red notice: cannot be approved yet"]],
      [{ rating: "amber", findings: found(1, "amber"), signed: { id: "s", name: "Olive", at: "2026-12-23T10:00:00Z" } }, ["Amber notice: signed by the owner"]],
    ];
    for (const [notice, words] of cases) {
      rows.notice = notice;
      const m = await page();
      const s = strip(m);
      for (const w of words) expect(s).toContain(w);
      expect(m.indexOf(s)).toBeGreaterThan(m.indexOf("</h1>"));
      expect(m.indexOf(s)).toBeLessThan(m.indexOf(">Preview</h2>"));
      for (const to of ["notice", "approve"]) {
        expect(s).toContain(`href="#${to}"`);
        expect(m.match(new RegExp(` id="${to}"`, "g"))).toHaveLength(1);
      }
      // The notice's own words stay in the notice.
      expect(s).not.toMatch(/Reason \d/);
    }
  });
  it("tells marketing who approves once, and offers no link to a button they don't have", async () => {
    rows.role = "marketing";
    rows.tables.content_items = [item("1")];
    rows.notice = { signoff: ["clinical_claim"] };
    const m = await page();
    expect(m.match(/The owner or a clinician approves this/g)).toHaveLength(1);
    expect(m).not.toMatch(/href="#approve"|>Approve<\/button>/);
  });
  it.each(["story", "tv_video", "carousel"])("%s: every frame is on the page without sideways scrolling", async (format) => {
    const frames = Array.from({ length: 5 }, (_, i) => ({ heading: `Heading ${i + 1}`, body: `Body ${i + 1}`, seconds: 7 }));
    rows.tables.content_items = [item("1", { format, body: { ...item("1").body, frames } })];
    const m = await page();
    const preview = m.slice(m.indexOf(">Preview</h2>"), m.indexOf("Added to the caption"));
    expect(preview.match(/<img /g)).toHaveLength(5);
    expect(preview).not.toMatch(/overflow-x|shrink-0/);
    expect(preview).toMatch(/class="mt-3 grid /);
    expect(preview).toContain(`alt="Design 1, ${format === "tv_video" ? "scene" : "slide"} 5 of 5"`);
    expect(preview.match(/Body 5/g)).toHaveLength(1);
  });
  it("approved: who, copy and download (AP2-07, AP2-18)", async () => {
    rows.tables.content_items = [item("1", { status: "approved", approved_by: "u1", approved_at: "2026-12-23T10:15:00Z", approved_via: "person" })];
    const m = await page();
    expect(m).toContain("Approved by Olive Owner, practice owner, on 23 Dec 2026, 10:15");
    expect(m).toMatch(/Copy caption[\s\S]*Posting from Arc isn(&#x27;|')t switched on yet/);
    expect(m).toContain("Download picture");
    expect(m).not.toContain(">Approve</button>");
  });
  it("archived: can be brought back, can't be approved", async () => {
    rows.tables.content_items = [item("1", { status: "archived" })];
    const m = await page();
    expect(m).toContain("Bring it back as a draft");
    expect(m).not.toContain(">Approve</button>");
  });
});

it("the content list names the approver and the notice", async () => {
  rows.tables.content_items = [item("1", { rating: "amber" }), item("2", { status: "approved", approved_by: "u1" })];
  const m = html(await ContentList({ params: Promise.resolve({ practiceId: "p" }), searchParams: Promise.resolve({}) }));
  expect(m).toContain("Draft: amber notice");
  expect(m).toContain("Olive Owner");
  expect(m).not.toContain("Ready for approval");
});
