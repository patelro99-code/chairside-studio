import { beforeEach, describe, expect, it, vi } from "vitest";

/** Public enquiry form: validation, sealing, and that no personal data leaves in emails or the database row. */
const PRACTICE = "33333333-3333-4333-8333-333333333333";
let rpcCalls: Array<[string, Record<string, unknown>]> = [];
let rpcError: { message: string; code?: string } | null = null;
let pageError: { message: string } | null = null;
let pageRow: { practice_id: string; treatment: string } | null = { practice_id: PRACTICE, treatment: "bonding" };
const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];

const chain = (result: unknown) => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
  q.maybeSingle = async () => result;
  q.single = async () => result;
  q.then = (resolve: (v: unknown) => void) => resolve(result);
  return q;
};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => (t === "landing_pages" ? chain({ data: pageRow, error: pageError }) : chain({ data: [{ user_id: "u1" }] })),
    rpc: async (fn: string, args: Record<string, unknown>) => (rpcCalls.push([fn, args]), { data: args.p_id, error: rpcError }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@practice.test" } } }) } },
  }),
}));
vi.mock("@/lib/email", () => ({ emailConfigured: () => true, sendEmail: vi.fn(async (m: (typeof sent)[number]) => (sent.push(m), { delivered: true, provider: "brevo" })) }));
vi.mock("@/lib/links", () => ({ createShortLink: vi.fn() }));

const { openContact, sealContact, submitEnquiry } = await import("@/lib/enquiries");
const base = { page: "ab23cdef", via: "k2m4n6p", channel: "qr", name: "Sam Jones", phone: "07700 900123", email: "", treatment: "bonding", window: "morning", existing: "no", consent: "on", trap: "" };

beforeEach(() => {
  rpcCalls = [];
  rpcError = null;
  pageError = null;
  pageRow = { practice_id: PRACTICE, treatment: "bonding" };
  sent.length = 0;
});

describe("contact sealing", () => {
  it("round-trips, and refuses to open under another practice or enquiry", () => {
    const sealed = sealContact(PRACTICE, "e1", { name: "Sam", phone: "07700 900123", email: null });
    expect(sealed).not.toContain("Sam");
    expect(openContact(PRACTICE, "e1", sealed)).toEqual({ name: "Sam", phone: "07700 900123", email: null });
    expect(openContact(PRACTICE, "e2", sealed)).toBeNull();
    expect(openContact("44444444-4444-4444-8444-444444444444", "e1", sealed)).toBeNull();
  });
});

describe("enquiry form", () => {
  it("needs consent, a name, and a phone or email", async () => {
    const errors = async (change: Record<string, unknown>) => (await submitEnquiry({ ...base, ...change })).errors;
    expect(await errors({ consent: undefined })).toEqual({ consent: expect.stringMatching(/tick the box/) });
    expect(await errors({ name: "" })).toEqual({ name: expect.stringMatching(/name/) });
    expect(await errors({ phone: "", email: "" })).toEqual({ phone: expect.stringMatching(/phone number or an email/) });
    expect(await errors({ phone: "call me <script>" })).toEqual({ phone: expect.stringMatching(/phone number/) });
    expect(rpcCalls).toHaveLength(0);
  });

  it("reports every problem at once, and says it was not sent", async () => {
    const r = await submitEnquiry({ ...base, name: "", phone: "", email: "", consent: undefined });
    expect(r).toMatchObject({ ok: false, message: "Not sent yet. Please check the 3 answers marked above." });
    expect(Object.keys(r.errors ?? {}).sort()).toEqual(["consent", "name", "phone"]);
  });

  it("gives a retry of the same form the same enquiry id, and a corrected one a new id", async () => {
    const form = "9b2f6c1e-3a54-4c58-9d0e-6f1a2b3c4d5e";
    await submitEnquiry({ ...base, form });
    await submitEnquiry({ ...base, form });
    await submitEnquiry({ ...base, form, phone: "07700 900124" });
    const ids = rpcCalls.map(([, a]) => a.p_id);
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(ids[0]).not.toBe(form);
  });

  it("treats an enquiry that is already saved as sent, without telling the practice twice", async () => {
    rpcError = { code: "23505", message: 'duplicate key value violates unique constraint "enquiries_pkey"' };
    expect(await submitEnquiry({ ...base, form: "9b2f6c1e-3a54-4c58-9d0e-6f1a2b3c4d5e" })).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
  });

  it("says plainly when it was not sent because the database could not be reached", async () => {
    pageError = { message: "fetch failed" };
    expect(await submitEnquiry(base)).toEqual({ ok: false, message: expect.stringMatching(/^Not sent\./) });
  });

  it("drops bots quietly via the honeypot", async () => {
    expect(await submitEnquiry({ ...base, trap: "Acme" })).toEqual({ ok: true });
    expect(rpcCalls).toHaveLength(0);
  });

  it("submits sealed contact details only, with the link that brought the visitor", async () => {
    expect(await submitEnquiry(base)).toEqual({ ok: true });
    const [fn, args] = rpcCalls[0];
    expect(fn).toBe("submit_enquiry");
    expect(args).toMatchObject({ p_page_slug: "ab23cdef", p_link_slug: "k2m4n6p", p_channel: "qr", p_treatment: "bonding", p_window: "morning", p_existing: false });
    expect(JSON.stringify(args)).not.toMatch(/Sam Jones|07700/);
    expect(openContact(PRACTICE, args.p_id as string, args.p_sealed as string)).toEqual({ name: "Sam Jones", phone: "07700 900123", email: null });
  });

  it("emails the practice without any personal details", async () => {
    await submitEnquiry(base);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toMatch(/Sam|07700/);
    expect(sent[0].subject).toBe("New enquiry: Composite bonding");
  });

  it("explains, without leaking internals, when the page is gone or the brake is on", async () => {
    pageRow = null;
    expect(await submitEnquiry(base)).toEqual({ ok: false, message: expect.stringMatching(/no longer available/) });
    pageRow = { practice_id: PRACTICE, treatment: "bonding" };
    rpcError = { message: "Too many enquiries right now; please call the practice" };
    expect(await submitEnquiry(base)).toEqual({ ok: false, message: expect.stringMatching(/call the practice/) });
  });
});
