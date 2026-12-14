import { beforeEach, describe, expect, it, vi } from "vitest";

/** Raw case photos: only owner and clinician see them unless the patient's consent is live. */
const ASSET = "11111111-1111-4111-8111-111111111111";
const PRACTICE = "22222222-2222-4222-8222-222222222222";
let role = "marketing";
let cases: Array<{ id: string }> = [];
let consent: Record<string, boolean | null> = {};
let rpcError: { message: string } | null = null;

const chain = (result: unknown) => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "or"]) q[m] = () => q;
  q.maybeSingle = async () => result;
  q.then = (resolve: (v: unknown) => void) => resolve(result);
  return q;
};
vi.mock("@/lib/practice", () => ({ requirePractice: async () => ({ role }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => chain({ data: { id: ASSET } }) }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => chain({ data: cases }),
    rpc: async (_fn: string, args: { p_case_id: string }) => ({ data: rpcError ? null : consent[args.p_case_id] ?? false, error: rpcError }),
  }),
}));
vi.mock("@/lib/media/process", () => ({ readAsset: async () => ({ bytes: Buffer.from("jpg"), contentType: "image/jpeg" }) }));
vi.mock("@/lib/photo-edits", () => ({ readEditBase: async () => null, readStyledBest: async () => null }));

const { GET } = await import("@/app/app/[practiceId]/media/file/[assetId]/[variant]/route");
const get = () => GET(new Request("http://x"), { params: Promise.resolve({ practiceId: PRACTICE, assetId: ASSET, variant: "original" }) });

beforeEach(() => {
  cases = [{ id: "case-1" }];
  consent = { "case-1": true };
  rpcError = null;
});

describe("case photo access", () => {
  it.each(["owner", "clinician"])("%s always sees case photos, even without consent", async (r) => {
    role = r;
    consent = { "case-1": false };
    expect((await get()).status).toBe(200);
  });

  it.each(["marketing", "viewer", "super_admin", "some_future_role"])("%s is refused when consent is not live", async (r) => {
    role = r;
    consent = { "case-1": false };
    expect((await get()).status).toBe(403);
  });

  it("marketing sees photos while consent is live, and is refused if any linked case lapses", async () => {
    role = "marketing";
    expect((await get()).status).toBe(200);
    cases = [{ id: "case-1" }, { id: "case-2" }];
    consent = { "case-1": true, "case-2": false };
    expect((await get()).status).toBe(403);
  });

  it("fails closed when the consent lookup errors", async () => {
    role = "marketing";
    rpcError = { message: "db down" };
    expect((await get()).status).toBe(403);
  });

  it("photos outside any case are unaffected", async () => {
    role = "marketing";
    cases = [];
    expect((await get()).status).toBe(200);
  });
});
