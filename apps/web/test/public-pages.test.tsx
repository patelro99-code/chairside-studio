import { readFileSync } from "node:fs";
import { emergencyBanner } from "@chairside/content";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiryForm, type EnquiryFormProps } from "@/app/t/[slug]/enquiry-form";
import { PilotForm } from "@/app/pilot-form";
import { PhoneText } from "@/components/phone-text";
import { sendOrKeep } from "@/components/use-send";
import { bannerLines } from "@/lib/banner-lines";
import { reelClock, shouldPlay } from "@/lib/reel-clock";

let count: number | null = 0;
let rpc: { data: unknown; error: { message: string } | null } = { data: true, error: null };
const calls: string[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ gte: async () => ({ count }) }) }),
    rpc: async (fn: string) => (calls.push(fn), rpc),
  }),
}));
let forced: unknown;
vi.mock("@/components/use-send", async (original) => {
  const real = await original<typeof import("@/components/use-send")>();
  return { ...real, useSend: ((a, i, f) => (forced ? { ...real.useSend(a, i, f), state: forced } : real.useSend(a, i, f))) as typeof real.useSend };
});

const { requestPilot } = await import("@/app/pilot-actions");
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const props: EnquiryFormProps = {
  formId: "9b2f6c1e-3a54-4c58-9d0e-6f1a2b3c4d5e",
  page: "ab23cdef",
  via: null,
  channel: null,
  treatment: "implants",
  practiceName: "Riverside Dental",
  phone: "01234 567890",
  buttonBg: "#1b2533",
  notice: "Notice.",
  treatments: [["implants", "Dental implants"]],
  windows: [["any", "Any time"]],
};

beforeEach(() => {
  forced = undefined;
  count = 0;
  rpc = { data: true, error: null };
  calls.length = 0;
});

describe("public claims", () => {
  it("promises nothing the product does not keep, on the landing, sign-in and shared pages", () => {
    for (const p of ["app/page.tsx", "app/login/page.tsx", "app/layout.tsx"]) {
      expect(read(p), p).not.toMatch(/pseudonym|always mentioned|every word|nothing (is |goes |publish)|signs off everything|only when a clinician|only with clinician|bring private patients|stays in London|one[- ]click|scheduled takedown|right disclosure|append-only/i);
    }
  });
});

describe("enquiry form", () => {
  it("shows each error beside its own field, tied to it for screen readers", () => {
    forced = { ok: false, message: "Not sent yet.", errors: { name: "Please enter your name.", consent: "Please tick the box." } };
    const html = renderToStaticMarkup(<EnquiryForm {...props} />);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="enquiry-name-error"[^>]*name="name"/);
    expect(html).toContain('id="enquiry-name-error"');
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="enquiry-consent-error enquiry-consent-hint"[^>]*name="consent"/);
    expect(html).not.toMatch(/<input[^>]*aria-invalid[^>]*name="phone"/);
  });

  it("has a required tick box, sends the form id, and offers browsers no reason to fill the spam trap", () => {
    const html = renderToStaticMarkup(<EnquiryForm {...props} />);
    expect(html).toMatch(/<input type="checkbox"[^>]*required/);
    expect(html).toContain(`name="form" value="${props.formId}"`);
    expect(html).toContain("Leave this empty");
    expect(html).not.toMatch(/name="company"|>Company</);
    expect(read("app/t/[slug]/enquiry-form.tsx")).not.toContain("text-[15px]");
  });

  it("sends none of the content package to the patient's phone", () => {
    expect(read("app/t/[slug]/enquiry-form.tsx")).not.toMatch(/import (?!type)[^;]*"@chairside\/content/);
  });

  it("turns a dropped connection into a plain answer instead of a crash", async () => {
    const failed = { ok: false, message: "Not sent." };
    expect(await sendOrKeep(async () => Promise.reject(new TypeError("Failed to fetch")), null as unknown as typeof failed, new FormData(), failed)).toBe(failed);
  });
});

describe("emergency banner", () => {
  it("puts each number on its own line without changing a word", () => {
    for (const phone of ["01234 567890", null]) {
      const text = emergencyBanner("St. Mary's Dental", phone);
      const lines = bannerLines(text);
      expect(lines).toHaveLength(3);
      expect(lines.join(" ")).toBe(text);
    }
  });

  it("keeps the full stop with the number", () => {
    const html = renderToStaticMarkup(<PhoneText>{"Call us on 01234 567890. Thank you."}</PhoneText>);
    expect(html).toMatch(/<span class="whitespace-nowrap"><a[^>]*>01234 567890<\/a>\.<\/span> Thank you\./);
  });
});

describe("invitation form", () => {
  it("has a visible label on every field", () => {
    const html = renderToStaticMarkup(<PilotForm />);
    for (const l of ["Your name", "Practice name", "Work email", "Your role", "Anything we should know? (optional)"]) expect(html).toContain(`${l}<`);
    expect(html).not.toContain("placeholder=");
  });

  const form = () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: "Sam Jones", practice: "Riverside", email: "sam@practice.test", role: "Practice owner", message: "" })) f.set(k, v);
    return f;
  };
  it("says it was not sent at the hourly limit, rather than thanking the visitor", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    count = 200;
    expect(await requestPilot({ ok: false, message: null }, form())).toEqual({ ok: false, message: expect.stringMatching(/^Not sent.*try again later/) });
    expect(calls).toEqual([]);
  });
  it("saves a request below the limit, and tells a failed save apart from a wrong answer", async () => {
    count = 199;
    expect((await requestPilot({ ok: false, message: null }, form())).ok).toBe(true);
    rpc = { data: null, error: { message: "fetch failed" } };
    expect((await requestPilot({ ok: false, message: null }, form())).message).toBe("Not sent. Please try again.");
  });
});

describe("homepage Reel", () => {
  it("moves only while on screen, in an open tab and not paused", () => {
    expect(shouldPlay({ paused: false, onScreen: true, tabVisible: true })).toBe(true);
    expect(shouldPlay({ paused: true, onScreen: true, tabVisible: true })).toBe(false);
    expect(shouldPlay({ paused: false, onScreen: false, tabVisible: true })).toBe(false);
    expect(shouldPlay({ paused: false, onScreen: true, tabVisible: false })).toBe(false);
  });
  it("carries on from where it stopped", () => {
    const c = reelClock();
    c.play(1000);
    c.play(1500);
    c.stop(3000);
    expect(c.seconds(9000)).toBe(2);
    c.play(10_000);
    expect(c.seconds(11_000)).toBe(3);
  });
});

describe("waiting-room sample", () => {
  it("keeps its words above the QR code", async () => {
    const { showcase } = await import("@/lib/showcase");
    const svg = Buffer.from((await showcase()).tv.split(",")[1], "base64").toString("utf8");
    const texts = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]*)</g)].map((m) => ({ y: Number(m[2]), size: Number(m[3]), text: m[4] }));
    const label = texts.find((t) => /scan to learn more/i.test(t.text))!;
    const last = texts.find((t) => /implant\.$/.test(t.text))!;
    expect(last.y + last.size * 0.3).toBeLessThan(label.y - label.size);
  });
});

describe("finding your way", () => {
  it("gives every shell a skip link and a place for it to land", () => {
    for (const p of ["app/page.tsx", "app/t/[slug]/page.tsx", "components/app-shell.tsx"]) {
      expect(read(p), p).toContain("<SkipLink />");
      expect(read(p), p).toMatch(/id="main" tabIndex=\{-1\}/);
    }
  });
  it("shows the main menu on phones too, from the same list of links", () => {
    const shell = read("components/app-shell.tsx");
    expect(shell).toMatch(/<nav aria-label="Studio" className="flex flex-wrap[^"]*md:hidden"/);
    expect(shell.match(/links\.map\(/g)).toHaveLength(2);
  });
});
