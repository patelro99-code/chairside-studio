/** Restores a backup and compares it with live, row by row and object by object. Usage: tsx verify-backup.ts <rows.json> <live-structure.json> */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { catalog, restore, rowsOf, type Backup } from "./restore";
const backup = JSON.parse(readFileSync(process.argv[2], "utf8")) as Backup;
const live = JSON.parse(readFileSync(process.argv[3], "utf8")) as Record<string, string>;
const db = await restore(backup);
let bad = 0;
for (const [t, rows] of Object.entries(backup)) {
  const got = await rowsOf(db, t);
  if (JSON.stringify(got) !== JSON.stringify([...rows].sort())) { bad++; console.log("ROWS DIFFER", t, rows.length, got.length); }
}
console.log(`${Object.keys(backup).length - bad} of ${Object.keys(backup).length} tables identical`);
const mine = await catalog(db);
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const diff = [...new Set([...Object.keys(mine), ...Object.keys(live)])].filter((k) => !mine[k] || md5(mine[k]) !== live[k]);
console.log(`${Object.keys(live).length} live objects, ${diff.length} differ`);
for (const k of diff) console.log(" ", k, !mine[k] ? "(only live)" : !live[k] ? "(only copy)" : "(changed)");
