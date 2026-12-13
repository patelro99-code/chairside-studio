import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createZip, safeZipPath } from "../src/index";

const py = (file: string) =>
  JSON.parse(
    execFileSync("python3", ["-I", "-c", "import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({i.filename: z.read(i).decode('latin-1') for i in z.infolist()}))", file]).toString(),
  ) as Record<string, string>;

describe("zip writer", () => {
  it("produces an archive standard tools open, with text and binary entries intact", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);
    const big = "Individual results vary. ".repeat(400);
    const zip = createZip([
      { path: "README.txt", data: "Composite bonding — consent recorded" },
      { path: "01-carousel/slide-1.png", data: png },
      { path: "01-carousel/caption.txt", data: big },
    ]);
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    const file = join(dir, "pack.zip");
    writeFileSync(file, zip);
    const out = py(file);
    expect(Object.keys(out)).toEqual(["README.txt", "01-carousel/slide-1.png", "01-carousel/caption.txt"]);
    expect(Buffer.from(out["README.txt"], "latin1").toString("utf8")).toBe("Composite bonding — consent recorded");
    expect([...Buffer.from(out["01-carousel/slide-1.png"], "latin1")]).toEqual([...png]);
    expect(out["01-carousel/caption.txt"]).toBe(big);
    expect(zip.length).toBeLessThan(big.length); // compressed
  });

  it("is deterministic and refuses unsafe or duplicate paths", () => {
    const a = createZip([{ path: "a.txt", data: "x" }]);
    expect(createZip([{ path: "a.txt", data: "x" }]).equals(a)).toBe(true);
    expect(safeZipPath("../../etc/passwd")).toBe("etc/passwd");
    expect(safeZipPath("a\\..\\b.txt")).toBe("a/b.txt");
    expect(() => safeZipPath("../..")).toThrow(/Bad path/);
    expect(() => createZip([{ path: "a.txt", data: "1" }, { path: "./a.txt", data: "2" }])).toThrow(/Duplicate/);
  });
});
