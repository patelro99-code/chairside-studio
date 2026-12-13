import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { channelForFormat, CONSENT_CHANNELS, FORMATS, planPack, validateConsentForm, type ContentFormat, type PackItem } from "../src/index";

const SQL = readFileSync(join(__dirname, "../../../supabase/migrations/20261213002100_consent_ledger.sql"), "utf8");

describe("consent scope", () => {
  it("matches the database's channel list and format mapping exactly", () => {
    expect(SQL).toContain(`array[${CONSENT_CHANNELS.map((c) => `'${c}'`).join(", ")}]::text[]`);
    const fn = SQL.slice(SQL.indexOf("function private.channel_for_format"), SQL.indexOf("$$;", SQL.indexOf("function private.channel_for_format")));
    for (const f of Object.keys(FORMATS) as ContentFormat[]) {
      const ch = channelForFormat(f);
      const sqlLine = fn.split("\n").find((l) => l.includes(`'${f}'`));
      expect(sqlLine ? sqlLine.includes(`'${ch}'`) : ch === "social", `${f} -> ${ch}`).toBe(true);
    }
    expect([channelForFormat("tv_video"), channelForFormat("leaflet"), channelForFormat("gbp_post"), channelForFormat("follow_up_email")]).toEqual(["in_practice", "print", "web", "email"]);
  });

  it("validates the consent form like the database does", () => {
    const base = { channels: ["social", "print", "nonsense"], fullFace: false, photosCheckedNoFullFace: true, signedOn: "2026-12-01", expiresOn: null, documentSha256: null };
    expect(validateConsentForm(base, "2026-12-13")).toEqual({ ok: true, channels: ["print", "social"] });
    expect(validateConsentForm({ ...base, channels: [] }, "2026-12-13").ok).toBe(false);
    expect(validateConsentForm({ ...base, signedOn: "2026-12-14" }, "2026-12-13")).toMatchObject({ ok: false, message: expect.stringMatching(/future/) });
    expect(validateConsentForm({ ...base, expiresOn: "2026-12-12" }, "2026-12-13")).toMatchObject({ ok: false, message: expect.stringMatching(/expired/) });
    expect(validateConsentForm({ ...base, photosCheckedNoFullFace: false }, "2026-12-13")).toMatchObject({ ok: false, message: expect.stringMatching(/full face/) });
    expect(validateConsentForm({ ...base, photosCheckedNoFullFace: false, fullFace: true }, "2026-12-13").ok).toBe(true);
    expect(validateConsentForm({ ...base, documentSha256: "xyz" }, "2026-12-13").ok).toBe(false);
  });

  it("packs only what the consent covers, and says so", () => {
    const item = (id: string, format: ContentFormat): PackItem => ({ id, format, status: "approved", compliancePassed: true, complianceStatus: "needs_clinician_signoff", frames: 1, disclosures: ["GDC 123456"], title: id });
    const kit = { title: "Bonding", status: "approved", isClinical: true, payloads: {} };
    const p = planPack(kit, [item("car", "carousel"), item("fly", "leaflet"), item("tv", "tv_video")], ["social"]);
    expect(new Set(p.files.map((f) => f.itemId))).toEqual(new Set(["car"]));
    expect(p.excluded.map((e) => e.reason)).toEqual(["Not covered by the patient's consent (printed flyers)", "Not covered by the patient's consent (in-practice screens)"]);
    expect(p.readme).toMatch(/incomplete: true/);
    expect(p.readme).toMatch(/pseudonymised clinical images/);
    expect(planPack({ ...kit, consentBlocked: true }, [item("car", "carousel")])).toMatchObject({ allowed: false, reason: expect.stringMatching(/withdrawn or has expired/) });
  });
});
