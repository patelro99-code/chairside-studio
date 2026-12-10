import { describe, expect, it } from "vitest";
import { dropboxWatch, googleDriveWatch, oneDriveWatch, watchOps } from "../src/index";

function mock(routes: Array<[RegExp, number, unknown]>) {
  const calls: Array<{ url: string; body?: string }> = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body as string | undefined });
    const r = routes.find(([re]) => re.test(String(url)));
    if (!r) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(r[2]), { status: r[1] });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("watch folders", () => {
  it("Dropbox lists only the designated folder, non-recursively, then continues from its cursor", async () => {
    const { f, calls } = mock([
      [/list_folder\/continue/, 200, { entries: [{ ".tag": "file", id: "id:2", name: "b.jpg", size: 50000 }], cursor: "c2" }],
      [/list_folder$/, 200, { entries: [{ ".tag": "file", id: "id:1", name: "a.JPG", size: 50000 }, { ".tag": "file", id: "id:x", name: "notes.pdf" }, { ".tag": "folder", id: "id:f", name: "sub" }], cursor: "c1" }],
    ]);
    const w = dropboxWatch(f);
    const first = await w.listNewFiles("t", "id:folder", null);
    expect(first).toEqual({ files: [{ id: "id:1", name: "a.JPG", size: 50000, createdAt: null, rev: null, mimeType: "image/jpeg" }], cursor: "c1" });
    expect(JSON.parse(calls[0].body!)).toEqual({ path: "id:folder", recursive: false, limit: 200 });
    const next = await w.listNewFiles("t", "id:folder", "c1");
    expect(next.files.map((x) => x.id)).toEqual(["id:2"]);
    expect(JSON.parse(calls[1].body!)).toEqual({ cursor: "c1" });
  });

  it("Dropbox create is idempotent when the folder already exists", async () => {
    const { f } = mock([
      [/create_folder_v2/, 409, { error: "path/conflict" }],
      [/get_metadata/, 200, { ".tag": "folder", id: "id:existing", name: "x", path_display: "/Chairside Studio - Consented Cases" }],
    ]);
    expect(await dropboxWatch(f).createFolder("t", "Chairside Studio - Consented Cases")).toEqual({ id: "id:existing", name: "/Chairside Studio - Consented Cases" });
  });

  it("Google Drive queries only children of the folder, newer than the cursor", async () => {
    const { f, calls } = mock([[/drive\/v3\/files\?/, 200, { files: [{ id: "g1", name: "p.jpg", size: "60000", createdTime: "2026-12-06T10:00:00.000Z" }] }]]);
    const r = await googleDriveWatch(f).listNewFiles("t", "folder123", "2026-12-05T00:00:00.000Z");
    const q = new URL(calls[0].url).searchParams.get("q")!;
    expect(q).toContain("'folder123' in parents");
    expect(q).toContain("createdTime > '2026-12-05T00:00:00.000Z'");
    expect(r.cursor).toBe("2026-12-06T10:00:00.000Z");
    await expect(googleDriveWatch(f).listNewFiles("t", "x' or '1'='1", null)).rejects.toThrow(/Invalid folder/);
  });

  it("OneDrive filters to images created after the cursor", async () => {
    const { f } = mock([
      [/children/, 200, { value: [
        { id: "o1", name: "old.jpg", createdDateTime: "2026-12-01T00:00:00Z", file: { mimeType: "image/jpeg" } },
        { id: "o2", name: "new.jpg", createdDateTime: "2026-12-06T00:00:00Z", file: { mimeType: "image/jpeg" } },
        { id: "o3", name: "doc.docx", createdDateTime: "2026-12-06T00:00:00Z", file: { mimeType: "application/msword" } },
      ] }],
    ]);
    const r = await oneDriveWatch(f).listNewFiles("t", "ABC!1", "2026-12-02T00:00:00Z");
    expect(r.files.map((x) => x.id)).toEqual(["o2"]);
  });

  it("sandbox watch ops work without credentials", async () => {
    const w = watchOps("dropbox", false);
    expect((await w.createFolder("t", "Chairside Studio - Consented Cases")).id).toBe("sandbox-folder");
    expect((await w.listNewFiles("t", "sandbox-folder", null)).files).toEqual([]);
  });
  it("browses subfolders on every provider, scoped to the folder and validated", async () => {
    const d = mock([[/list_folder$/, 200, { entries: [{ ".tag": "folder", id: "id:c", name: "Bonding", path_display: "/Cases/Bonding" }, { ".tag": "file", id: "id:f", name: "a.jpg" }] }]]);
    expect(await dropboxWatch(d.f).listSubfolders("t", "id:cases")).toEqual([{ id: "id:c", name: "/Cases/Bonding" }]);
    expect(JSON.parse(d.calls[0].body!)).toEqual({ path: "id:cases", recursive: false, limit: 200 });
    await expect(dropboxWatch(d.f).listSubfolders("t", "/../../etc")).rejects.toThrow(/Invalid/);

    const g = mock([[/drive\/v3\/files/, 200, { files: [{ id: "g1", name: "Implants" }] }]]);
    expect(await googleDriveWatch(g.f).listSubfolders("t", "parent_1")).toEqual([{ id: "g1", name: "Implants" }]);
    expect(new URL(g.calls[0].url).searchParams.get("q")).toContain("'parent_1' in parents");
    await expect(googleDriveWatch(g.f).listSubfolders("t", "x' or 1=1")).rejects.toThrow(/Invalid/);

    const o = mock([[/children/, 200, { value: [{ id: "o1", name: "Cases", folder: {} }, { id: "o2", name: "a.jpg", file: {} }] }]]);
    expect(await oneDriveWatch(o.f).listSubfolders("t", "ABC!123")).toEqual([{ id: "o1", name: "Cases" }]);

    const sb = watchOps("dropbox", false);
    expect((await sb.listSubfolders("t", "sandbox-folder")).length).toBe(2);
  });
});
