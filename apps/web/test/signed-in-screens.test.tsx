import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { framesFor, type ContentBody } from "@chairside/content";

const FP = "a".repeat(64);
const db = vi.hoisted(() => ({ writes: [] as Array<Record<string, unknown>>, filters: [] as unknown[][], checked: "", approved: "", item: {} as Record<string, unknown> }));
const approveItemAsMe = vi.hoisted(() => vi.fn(async () => ({ ok: true, message: "Approved." })));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/practice", () => ({ requirePracticeRole: async () => ({ userId: "user-1", role: "owner", practice: {} }), ROLE_LABEL: { owner: "Practice owner", clinician: "Clinician", marketing: "Marketing staff" } }));
vi.mock("@/lib/signoff", () => ({ approveItemAsMe, plain: (s: string) => s }));
vi.mock("@/lib/content/generate", () => ({ generateContent: async () => "", GenerateError: class extends Error {} }));
vi.mock("@/lib/content/context", () => ({ ITEM_COLUMNS: "id", runCompliance: async () => ({ passed: true, rating: "green", summary: "", findings: [] }) }));
vi.mock("@/app/studio/[practiceId]/actions", () => ({}));
const table = () => {
  const q: Record<string, unknown> = {};
  let cols = "";
  for (const m of ["eq", "neq", "in", "limit", "order"]) q[m] = (...a: unknown[]) => { db.filters.push([m, ...a]); return q; };
  q.select = (c: string) => { cols = c; return q; };
  q.update = (u: Record<string, unknown>) => { db.writes.push(u); return q; };
  const row = () => ({ data: cols === "checked_fingerprint" ? { checked_fingerprint: db.checked } : cols === "approved_fingerprint" ? { approved_fingerprint: db.approved } : db.item, error: null });
  q.single = q.maybeSingle = async () => row();
  q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok);
  return q;
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: table }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table }) }));

import { ApproveButton, ContentEditor, LinkForm } from "@/app/app/[practiceId]/content/[itemId]/forms";
import { approveContent, restoreContent, saveContent } from "@/app/app/[practiceId]/content/actions";
import { UnsavedEdits } from "@/app/app/[practiceId]/content/unsaved-edits";
import { InviteForm } from "@/app/app/[practiceId]/team/invite-form";
import { ConsentForm } from "@/app/studio/[practiceId]/consent-queue";
import { PhotoDrop } from "@/app/studio/[practiceId]/photos/photo-drop";
import { safeNextPath } from "@/lib/app-url";
import { newConsentProblem, signedOnProblem } from "@/lib/consent-date";
import { editMark, followPicture, frameWords, markEdited, pictureAlt, pictureTextField, sameDraft } from "@/lib/content/draft-text";
import { sourceNote, writtenBy } from "@/lib/content/sources";
import { approvedLine } from "@/lib/people";
import { campaignWaits, homeLine, statusLabel, waitingFirst } from "@/lib/waiting";

const src = (p: string) => readFileSync(join(__dirname, "../src/app", p), "utf8");
const body: ContentBody = { title: "Our team", hook: "Meet our team", caption: "Come and say hello.", hashtags: ["#team"], altText: "", frames: [], sections: [{ heading: "Hi", body: "A friendly face." }], callToAction: "Call us" };
const brand = { color_primary: "#111111", color_accent: "#222222", color_surface: "#ffffff", color_text: "#000000", enforce_brand_theme_by_default: true };
const button = (markup: string, label: string) => markup.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";

describe("approving exactly what is on screen (PILOT-1)", () => {
  beforeEach(() => {
    db.writes = []; db.filters = [];
    db.checked = db.approved = FP;
    db.item = { id: "i", practice_id: "p", format: "social_post", body };
    approveItemAsMe.mockClear();
  });
  it("Approve is off while there are unsaved edits, and says why", () => {
    const b = <ApproveButton practiceId="p" itemId="i" seen={FP} disabled={false} />;
    expect(button(html(<UnsavedEdits>{b}</UnsavedEdits>), "Approve")).not.toMatch(/disabled=""/);
    const off = html(<UnsavedEdits initial>{b}</UnsavedEdits>);
    expect(button(off, "Approve")).toMatch(/disabled=""/);
    expect(off).toMatch(/changes that aren(&#x27;|')t saved/);
  });
  it("any change to words or timings counts as unsaved; key order doesn't", () => {
    expect(sameDraft(body, Object.fromEntries(Object.entries(body).reverse()) as unknown as ContentBody)).toBe(true);
    for (const change of [{ title: "x" }, { hook: "x" }, { caption: "x" }, { altText: "x" }, { callToAction: "x" }, { hashtags: [] }, { sections: [{ heading: "Hi", body: "x" }] }]) expect(sameDraft(body, { ...body, ...change }), JSON.stringify(change)).toBe(false);
    const f = { ...body, frames: [{ heading: "a", body: "b", seconds: 5 }] };
    expect(sameDraft(f, { ...f, frames: [{ heading: "a", body: "b", seconds: 9 }] })).toBe(false);
  });
  it("the editor reports it and the page wires both together", () => {
    expect(src("app/[practiceId]/content/[itemId]/forms.tsx")).toMatch(/useReportUnsaved\(dirty \|\| pending\)/);
    const page = src("app/[practiceId]/content/[itemId]/page.tsx");
    expect(page.indexOf("<UnsavedEdits>")).toBeLessThan(page.indexOf("<ApproveButton"));
    expect(page.indexOf("</UnsavedEdits>")).toBeGreaterThan(page.indexOf("<ContentEditor"));
  });
  it("the server approves the draft that was seen, and nothing else", async () => {
    expect((await approveContent("p", "i", FP)).ok).toBe(true);
    db.checked = "b".repeat(64);
    approveItemAsMe.mockClear();
    const r = await approveContent("p", "i", FP);
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/changed since you opened it/) });
    expect((await approveContent("p", "i", "")).ok).toBe(false);
    expect(approveItemAsMe).not.toHaveBeenCalled();
  });
  it("takes the approval back if someone saved in between", async () => {
    db.approved = "c".repeat(64);
    expect((await approveContent("p", "i", FP)).ok).toBe(false);
    expect(db.writes.at(-1)).toEqual({ status: "draft" });
  });
});

describe("home (AP2-16, AP2-17)", () => {
  const none = { designs: 0, campaigns: 0, pages: 0, casesAndPhotos: 0 };
  const o = { role: "owner" as const, hasWork: true, folderConnected: false };
  it("never says all caught up while anything waits", () => {
    for (const k of Object.keys(none)) for (const role of ["owner", "clinician", "marketing"] as const) expect(homeLine({ ...none, [k]: 1 }, { ...o, role })).not.toMatch(/caught up/);
    expect(homeLine({ ...none, designs: 2, campaigns: 1 }, o)).toBe("2 designs and 1 campaign need you.");
    expect(homeLine({ ...none, designs: 1 }, { ...o, role: "marketing" })).toBe("1 design is waiting for approval.");
    expect(homeLine(none, o)).toBe("You're all caught up.");
  });
  it("a new practice isn't told it's caught up, and automatic cases are promised only with a folder", () => {
    expect(homeLine(none, { ...o, hasWork: false })).not.toMatch(/caught up/);
    expect(homeLine(none, { ...o, folderConnected: true })).toMatch(/appear here on their own/);
  });
  it("lists drafts only, red first, then amber, then green", () => {
    const r = (id: string, rating: string, status = "draft", compliance_passed = true) => ({ id, status, compliance_passed, compliance: { rating }, created_at: `2026-12-0${id}` });
    expect(waitingFirst([r("1", "green"), r("2", "amber"), r("3", "red"), r("4", "green", "approved"), r("5", "green", "draft", false), r("6", "green")]).map((x) => x.id)).toEqual(["5", "3", "2", "6", "1"]);
  });
  it("a campaign with a draft left in it still waits", () => {
    expect(campaignWaits({ status: "approved" }, [{ status: "draft" }])).toBe(true);
    expect(campaignWaits({ status: "approved" }, [{ status: "approved" }])).toBe(false);
  });
  it("says the status in words", () => {
    const s = (rating: string | null, compliance_passed = true, status = "draft") => statusLabel({ status, compliance_passed, compliance: { rating } });
    expect([s("green"), s("amber"), s("red"), s("green", false), s(null), s("green", true, "approved")]).toEqual(["Draft", "Draft: amber notice", "Draft: red notice", "Draft: must change", "Draft: not checked yet", "Approved"]);
  });
});

describe("where the words come from after an edit (AP2-05)", () => {
  it("records who and when only if the words changed", () => {
    expect(editMark(markEdited(body, { ...body }, "u", "2026-12-23T10:00:00Z"))).toBeNull();
    const m = markEdited(body, { ...body, caption: "Botox" }, "u", "2026-12-23T10:00:00Z");
    expect(editMark(m)).toEqual({ by: "u", at: "2026-12-23T10:00:00Z" });
    expect(editMark(markEdited(m, { ...m }, "v"))).toEqual({ by: "u", at: "2026-12-23T10:00:00Z" });
  });
  it("then stops claiming there are no clinical facts in it", () => {
    const note = sourceNote("library", null, 0, { name: "Olive Owner", at: "2026-12-23T10:00:00Z" });
    expect(note).toBe("Edited by Olive Owner on 23 December 2026. Not Arc's library wording. Check every fact.");
    expect(writtenBy("library", true)).toBe("edited by your team");
  });
  it("saving a change records the editor", async () => {
    db.writes = []; db.item = { id: "i", practice_id: "p", format: "social_post", body };
    const fd = new FormData();
    fd.set("body", JSON.stringify({ ...body, caption: "New words", edited: { by: "someone-else", at: "2020-01-01" } }));
    const r = await saveContent("p", "i", { ok: false, message: null }, fd);
    expect(r.ok).toBe(true);
    expect(editMark(db.writes.at(-1)!.body as ContentBody)?.by).toBe("user-1");
  });
});

describe("approval screen", () => {
  const editor = (format: "social_post" | "story" | "reel" | "leaflet", b: ContentBody) => html(<ContentEditor practiceId="p" itemId="i" body={b} format={format} overrideTheme={false} themeOverride={null} brand={brand} />);
  const two = { ...body, frames: [{ heading: "One", body: "First", seconds: 5 }, { heading: "Two", body: "Second", seconds: 5 }] };
  it("Approve comes after the preview, the caption and the notice (AP2-10)", () => {
    const p = src("app/[practiceId]/content/[itemId]/page.tsx");
    const at = ["<h2 className=\"font-semibold\">Preview", ">Caption</h2>", "sourceNote(item", "<NoticePanel", "<ApproveButton", "<ContentEditor", ">Archive this design"].map((s) => p.indexOf(s));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("every box in the editor has a label (AP2-23)", () => {
    for (const m of [editor("story", two), editor("reel", two), editor("leaflet", body), editor("social_post", body), html(<LinkForm practiceId="p" itemId="i" />), html(<InviteForm practiceId="p" />)]) {
      const outside = m.replace(/<label[\s\S]*?<\/label>/g, "");
      expect(outside.match(/<(textarea|select)|<input(?![^>]*type="hidden")/g)).toBeNull();
    }
    expect(editor("story", two)).toMatch(/Slide (<!-- -->)?2(<!-- -->)? of (<!-- -->)?2/);
    for (const f of ["story", "reel"] as const) expect(editor(f, two).match(/<label[^>]*>Seconds on screen<input type="number"/g), f).toHaveLength(2);
  });
  it("shows the words drawn on the picture, bound to the field that is drawn (AP2-11)", () => {
    for (const b of [body, two]) {
      const f = pictureTextField("social_post", b)!;
      expect(b[f.list][f.index].body).toBe(framesFor("social_post", b)[0].body);
      expect(editor("social_post", b)).toMatch(/Text on the picture/);
    }
    expect(frameWords({ heading: "Meet us.", body: "Hello" })).toBe("Meet us. Hello");
    expect(pictureAlt("social_post", body)).toBe("Meet our team. A friendly face.");
    expect(pictureAlt("social_post", { ...body, sections: [{ heading: "", body: "word ".repeat(200) }] }).length).toBeLessThanOrEqual(300);
  });
  it("an automatic picture description follows the picture; a written one is kept", () => {
    const auto = { ...body, altText: pictureAlt("social_post", body) };
    expect(followPicture("social_post", auto, { ...auto, hook: "New" }).altText).toBe("New. A friendly face.");
    expect(followPicture("social_post", { ...body, altText: "Mine" }, { ...body, altText: "Mine", hook: "New" }).altText).toBe("Mine");
  });
  it("says who approved it, their role and when (AP2-07)", () => {
    expect(approvedLine({ by: { name: "Olive Owner", role: "Practice owner" }, at: "2026-12-23T10:15:00Z", via: "person" })).toMatch(/^Approved by Olive Owner, practice owner, on 23 Dec 2026, 10:15$/);
    expect(approvedLine({ by: null, at: null, via: "autopilot" })).toBe("Approved automatically by Autopilot");
  });
  it("the green panel says what was not checked (AP2-12)", () => {
    expect(src("studio/[practiceId]/notices/panel.tsx")).toMatch(/view\.passed && view\.rating === "green" && <p className="mt-1">This checks advertising wording only\. Please check the clinical facts\.<\/p>/);
  });
  it("Archive can be undone, and only ever comes back as a draft (AP2-25)", async () => {
    db.writes = []; db.filters = [];
    await expect(restoreContent("p", "i")).rejects.toThrow("redirect /app/p/content/i");
    expect(db.writes).toEqual([{ status: "draft" }]);
    expect(db.filters).toEqual([["eq", "id", "i"], ["eq", "practice_id", "p"], ["eq", "status", "archived"]]);
  });
});

describe("sign-in link stays inside this site (AP2-28)", () => {
  it.each(["//evil.example", "/\\evil.example", "\\\\evil.example", "https://evil.example", "javascript:alert(1)", "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "\t//evil.example", "/..//evil.example", "/.//evil.example", "/x/..//evil.example", "/%2e%2e//evil.example", "/%2F/evil.example", "/%2Fevil.example", "/%5Cevil.example", "/%09/evil.example", "%2F%2Fevil.example", "/%E0%A4%A", "", null, undefined])("%j is refused", (p) => {
    expect(safeNextPath(p, "/safe")).toBe("/safe");
  });
  it.each(["/", "/studio", "/studio/abc?x=1#top", "/account/password?welcome=1", "/login?next=%2Fstudio"])("%s still works", (p) => expect(safeNextPath(p, "/safe")).toBe(p));
});

describe("consent date (AP3-07)", () => {
  it("starts empty and required in the photo form, and Record is off until it's filled", () => {
    const m = html(<ConsentForm onSubmit={() => {}} onCancel={() => {}} pending={false} />);
    expect(m.match(/<input type="date"[^>]*>/)![0]).toMatch(/required=""[^>]*value=""/);
    expect(button(m, "Record consent")).toMatch(/disabled=""/);
  });
  it("starts empty in the Video studio and blocks the export", () => {
    const s = src("studio/[practiceId]/video/video-studio.tsx");
    expect(s).toMatch(/\[signedOn, setSignedOn\] = useState\(""\)/);
    expect(s).toMatch(/<input type="date" required value=\{signedOn\}/);
    expect(newConsentProblem({ firstName: "Sam", signedOn: "", agreed: true }, "2026-12-23")).toMatch(/Enter the date/);
    expect(newConsentProblem({ firstName: "Sam", signedOn: "2026-12-01", agreed: true }, "2026-12-23")).toBeNull();
    expect(newConsentProblem({ firstName: "Sam", signedOn: "2026-12-01", agreed: false }, "2026-12-23")).toMatch(/Confirm/);
    expect(signedOnProblem("2026-12-24", "2026-12-23")).toMatch(/future/);
  });
});

describe("nothing risky is chosen for people", () => {
  it("the invitation starts with no role (AP2-19)", () => {
    const m = html(<InviteForm practiceId="p" />);
    expect(m).toMatch(/<select[^>]*required=""/);
    expect(m).toMatch(/<option[^>]*value=""[^>]*selected=""[^>]*>Choose a role|<option[^>]*selected=""[^>]*value=""[^>]*>Choose a role/);
  });
  it("photo upload starts with no kind and is off until one is chosen (AP3-08)", () => {
    const m = html(<PhotoDrop practiceId="p" canUpload />);
    expect(m).not.toMatch(/aria-pressed="true"/);
    expect(m.match(/<input type="file"[^>]*>/)![0]).toMatch(/disabled=""/);
  });
});
