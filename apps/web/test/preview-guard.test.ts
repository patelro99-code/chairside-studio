import { describe, expect, it } from "vitest";
import { assertPreviewIsNotLive } from "../preview-guard";

const live = "https://qwrgydmaxykggemmifaw.supabase.co";
describe("previews never use the live database", () => {
  it("refuses to build a preview against live", () => expect(() => assertPreviewIsNotLive({ VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: live })).toThrow(/live database/));
  it("lets production use live, and previews use anything else", () => {
    expect(() => assertPreviewIsNotLive({ VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: live })).not.toThrow();
    expect(() => assertPreviewIsNotLive({ VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "https://other.supabase.co" })).not.toThrow();
  });
});
