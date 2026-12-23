import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Whole signed-in pages, drawn with made-up rows: nothing here connects to a database. */
const rows = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, role: "owner" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), redirect: () => {}, notFound: () => { throw new Error("404"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/practice", () => ({ requirePractice: async () => ({ userId: "u1", role: rows.role, practice: { id: "p", name: "Riverside", region: "uk", nhs_status: "private" } }), requirePracticeRole: async () => ({}), ROLE_LABEL: { owner: "Practice owner", clinician: "Clinician", marketing: "Marketing staff" } }));
vi.mock("@/lib/billing", () => ({ workspaceFlags: async () => ({ pro: false, access: "full" }) }));
vi.mock("@/lib/cases", () => ({ casesAwaitingConsent: async () => [] }));
vi.mock("@/lib/notices", () => ({ loadNotice: async () => ({ rating: "green", passed: true, findings: [], signoff: [], disclosures: ["Riverside"], fingerprint: "a".repeat(64), region: "uk", declaration: { id: 1, label: "Sign", body: "", draft: false }, locked: null, signed: null }) }));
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
    expect(m).toContain('alt="Headline words. Drawn words"');
    expect(m.indexOf(">Approve</button>")).toBeGreaterThan(m.indexOf("Caption words"));
    expect(m).toContain("This checks advertising wording only. Please check the clinical facts.");
    expect(m).not.toMatch(/Copy caption|Download picture/);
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
