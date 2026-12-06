import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  applyRecipe,
  assertNoMetadata,
  ctx,
  decryptFile,
  dropboxSource,
  encryptFile,
  generateKey,
  googleDriveSource,
  parseMasterKey,
  patientRefHash,
  resolveSource,
  sampleImage,
  sandboxMasterKey,
  sanitizeImage,
  unwrapKey,
  validateRecipe,
  wrapKey,
} from "../src/index";

describe("sanitizeImage", () => {
  it("strips EXIF incl. GPS and camera serial, and reports what was removed", async () => {
    const original = await sampleImage("#C9A27E", "t", true);
    const before = await sharp(original).metadata();
    expect(before.exif).toBeTruthy();
    const out = await sanitizeImage(original);
    expect(out.removed.exif).toBe(true);
    expect(out.removed.gps).toBe(true);
    await assertNoMetadata(out.bytes);
    expect(out.bytes.includes(Buffer.from("Serial-123456"))).toBe(false);
  });

  it("bakes EXIF orientation into pixels", async () => {
    const tall = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#f00" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const out = await sanitizeImage(tall);
    expect([out.width, out.height]).toEqual([100, 200]);
  });

  it("caps the long edge", async () => {
    const big = await sharp({ create: { width: 6000, height: 3000, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    const out = await sanitizeImage(big, { maxLongEdge: 2048 });
    expect(out.width).toBe(2048);
  });

  it("rejects non-images", async () => {
    await expect(sanitizeImage(Buffer.from("not an image"))).rejects.toThrow();
  });
});

describe("edit recipes", () => {
  it("validates and clamps untrusted recipes", () => {
    const r = validateRecipe({ crop: { x: -1, y: 0.2, w: 5, h: 0.5 }, redactions: [{ x: 0.1, y: 0.1, w: 0.1, h: 0.1, style: "evil" }, { foo: 1 }], rotate: 45, flip: "yes" });
    expect(r.crop).toEqual({ x: 0, y: 0.2, w: 1, h: 0.5 });
    expect(r.redactions).toHaveLength(1);
    expect(r.redactions![0].style).toBe("block");
    expect(r.rotate).toBeUndefined();
    expect(r.flip).toBeUndefined();
  });

  it("burns redactions in before cropping", async () => {
    const img = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const out = await applyRecipe(img, { redactions: [{ x: 0, y: 0, w: 0.5, h: 0.5, style: "block" }], crop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    expect([out.width, out.height]).toEqual([50, 50]);
    const { data } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true });
    const mean = data.reduce((a, b) => a + b, 0) / data.length;
    expect(mean).toBeLessThan(20); // fully black: redacted pixels can't be recovered by cropping
  });

  it("flips mirror shots", async () => {
    const img = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#000" } })
      .composite([{ input: { create: { width: 20, height: 20, channels: 3, background: "#fff" } }, left: 0, top: 0 }])
      .png()
      .toBuffer();
    const out = await applyRecipe(img, { flip: true });
    const { data, info } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true });
    const leftPixel = data[0];
    const rightPixel = data[(info.width - 1) * info.channels];
    expect(leftPixel).toBeLessThan(50);
    expect(rightPixel).toBeGreaterThan(200);
  });
});

describe("envelope encryption", () => {
  const mk = parseMasterKey("a".repeat(64))!;
  const practice = "11111111-1111-1111-1111-111111111111";
  const patient = "22222222-2222-2222-2222-222222222222";

  it("round-trips a file through practice KEK and patient DEK", () => {
    const kek = generateKey();
    const dek = generateKey();
    const wKek = wrapKey(mk, kek, ctx.practiceKek(practice));
    const wDek = wrapKey(kek, dek, ctx.patientDek(practice, patient));
    const ct = encryptFile(dek, Buffer.from("photo bytes"), ctx.file(practice, patient, "a1"));
    const kek2 = unwrapKey(mk, wKek, ctx.practiceKek(practice));
    const dek2 = unwrapKey(kek2, wDek, ctx.patientDek(practice, patient));
    expect(decryptFile(dek2, ct, ctx.file(practice, patient, "a1")).toString()).toBe("photo bytes");
  });

  it("binds ciphertext to its context (no swapping between records)", () => {
    const dek = generateKey();
    const ct = encryptFile(dek, Buffer.from("x"), ctx.file(practice, patient, "a1"));
    expect(() => decryptFile(dek, ct, ctx.file(practice, patient, "a2"))).toThrow();
    const kek = generateKey();
    const w = wrapKey(kek, dek, ctx.patientDek(practice, patient));
    expect(() => unwrapKey(kek, w, ctx.patientDek(practice, "other"))).toThrow();
  });

  it("crypto-shredding: without the wrapped DEK the file is unrecoverable", () => {
    const ct = encryptFile(generateKey(), Buffer.from("secret"), "c");
    expect(() => decryptFile(generateKey(), ct, "c")).toThrow();
  });

  it("detects tampering", () => {
    const dek = generateKey();
    const ct = encryptFile(dek, Buffer.from("secret"), "c");
    ct[ct.length - 1] ^= 1;
    expect(() => decryptFile(dek, ct, "c")).toThrow();
  });

  it("parses master keys strictly and derives a deterministic sandbox key", () => {
    expect(() => parseMasterKey("short")).toThrow();
    expect(parseMasterKey(undefined)).toBeNull();
    expect(parseMasterKey("[" + "b".repeat(64) + "](" + "b".repeat(64) + ")")!.equals(Buffer.alloc(32, 0xbb))).toBe(true);
    expect(parseMasterKey("`" + "c".repeat(64) + "`")!.length).toBe(32);
    expect(parseMasterKey(Buffer.alloc(32, 7).toString("base64"))!.length).toBe(32);
    expect(sandboxMasterKey("s").equals(sandboxMasterKey("s"))).toBe(true);
  });

  it("patient refs are normalised and practice-scoped", () => {
    const a = generateKey();
    expect(patientRefHash(a, " ab 123 ")).toBe(patientRefHash(a, "AB123"));
    expect(patientRefHash(a, "AB123")).not.toBe(patientRefHash(generateKey(), "AB123"));
  });
});

describe("photo sources", () => {
  it("falls back to the sandbox when credentials are missing", async () => {
    const { source, live } = resolveSource("dropbox", {});
    expect(live).toBe(false);
    const list = await source.listImages("sandbox");
    expect(list.items.length).toBeGreaterThan(0);
    const file = await source.download("sandbox", list.items[0].id);
    expect((await sharp(file.bytes).metadata()).format).toBe("jpeg");
  });

  it("builds a Dropbox authorise URL with offline, read-only scopes", () => {
    const url = new URL(dropboxSource({ clientId: "id", clientSecret: "s" }).authorizeUrl({ state: "st", redirectUri: "https://app/cb" }));
    expect(url.searchParams.get("token_access_type")).toBe("offline");
    expect(url.searchParams.get("scope")).not.toMatch(/write/);
  });

  it("lists Google Drive images through the adapter (mocked HTTP)", async () => {
    const f = (async (url: string) => {
      expect(String(url)).toContain("mimeType+contains");
      return new Response(JSON.stringify({ files: [{ id: "abc", name: "a.jpg", mimeType: "image/jpeg", size: "10" }], nextPageToken: "n2" }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await googleDriveSource({ clientId: "i", clientSecret: "s" }, f).listImages("tok");
    expect(r).toEqual({ items: [{ id: "abc", name: "a.jpg", mimeType: "image/jpeg", size: 10, modifiedAt: null }], next: "n2" });
  });

  it("refuses oversized downloads", async () => {
    const f = (async () => new Response("x", { status: 200, headers: { "content-length": String(40 * 1024 * 1024) } })) as unknown as typeof fetch;
    await expect(googleDriveSource({ clientId: "i", clientSecret: "s" }, f).download("t", "abc")).rejects.toThrow(/30 MB/);
  });
});
