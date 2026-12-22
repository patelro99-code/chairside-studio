import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
const uploads: Array<{ bucket: string; path: string }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    ...db,
    from: db.from,
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          uploads.push({ bucket, path });
          return { error: null };
        },
        download: async () => ({ data: null }),
      }),
    },
  }),
}));
const photo = await sharp({ create: { width: 200, height: 150, channels: 3, background: { r: 90, g: 100, b: 140 } } }).jpeg().toBuffer();
vi.mock("@/lib/media/process", () => ({ readAsset: vi.fn(async () => ({ bytes: photo, contentType: "image/jpeg" })) }));
const { polishAsset } = await import("../src/lib/polish");
const { classifyPhoto, visionConfigured } = await import("../src/lib/vision");

const P = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  uploads.length = 0;
  db = fakeDb({
    media_assets: [
      { id: "free", practice_id: P, bucket: "clinical-media", clinical_lock: false, status: "ready" },
      { id: "locked", practice_id: P, bucket: "clinical-media", clinical_lock: true, status: "ready" },
      { id: "vault", practice_id: P, bucket: "clinical-vault", clinical_lock: false, status: "ready" },
    ],
    media_derivatives: [{ id: "old", asset_id: "free", kind: "polished", superseded_at: null }],
  });
});

describe("polish derivatives", () => {
  it("writes a new file under derived/, retires the previous one, never touches the baseline", async () => {
    const r = await polishAsset("free", "mobile");
    expect(r.outcome).toBe("done");
    expect(uploads).toHaveLength(1);
    expect(uploads[0].bucket).toBe("clinical-media");
    expect(uploads[0].path).toMatch(new RegExp(`^${P}/derived/free/polished-\\d+\\.jpg$`));
    expect(db.tables.media_derivatives.find((d) => d.id === "old")?.superseded_at).toBeTruthy();
    const fresh = db.tables.media_derivatives.find((d) => d.id !== "old");
    expect((fresh?.recipe as { locked: boolean }).locked).toBe(false);
  });

  it("frames locked before/after photos without any tone change", async () => {
    const r = await polishAsset("locked");
    expect(r.outcome).toBe("skipped_locked");
    expect(r.recipe).toMatchObject({ locked: true, gains: [1, 1, 1], exposure: 1 });
  });

  it("never makes unencrypted copies of identifiable (vault) photos", async () => {
    expect(await polishAsset("vault")).toEqual({ outcome: "not_needed" });
    expect(uploads).toHaveLength(0);
  });
});

describe("vision", () => {
  it("is off without AWS and returns null rather than guessing", async () => {
    for (const k of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_ROLE_ARN", "AWS_PROFILE"]) vi.stubEnv(k, "");
    expect(visionConfigured()).toBe(false);
    expect(await classifyPhoto(photo, "11111111-1111-4111-8111-111111111111")).toBeNull();
    vi.unstubAllEnvs();
  });

  it("can be switched off explicitly even with AWS configured", () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "x");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "y");
    vi.stubEnv("VISION_CLASSIFICATION", "off");
    expect(visionConfigured()).toBe(false);
    vi.unstubAllEnvs();
  });
});
