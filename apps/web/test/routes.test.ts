import { describe, expect, it } from "vitest";
import { homeFor, loginRedirect, routeAccess } from "../src/lib/routes";

describe("public vs protected routes", () => {
  it.each(["/", "/login", "/sign-in", "/l/abc2345", "/t/ab23cdef", "/auth/confirm", "/api/webhooks/stripe", "/api/webhooks/cloud/dropbox", "/api/webhooks/cloud/google", "/api/webhooks/cloud/onedrive", "/api/cron/cloud", "/api/inngest"])("%s is public", (p) => {
    expect(routeAccess(p)).toBe("public");
  });
  it.each(["/studio", "/studio/0b5f6a7e-1111-4222-8333-944444444444", "/studio/0b5f6a7e-1111-4222-8333-944444444444/enquiries", "/app/x/media", "/admin", "/admin/practices/new", "/admin/storage", "/account/password", "/portal", "/api/connectors/dropbox/start"])(
    "%s needs a session",
    (p) => expect(routeAccess(p)).toBe("protected"),
  );
  it("does not treat look-alike paths as public or protected by prefix accident", () => {
    expect(routeAccess("/studios-showcase")).toBe("public");
    expect(routeAccess("/l")).toBe("public");
    expect(routeAccess("/administrator")).toBe("public");
  });
  it("sends admins to the console and everyone else to the studio", () => {
    expect(homeFor({ isSuperAdmin: true })).toBe("/admin");
    expect(homeFor({ isSuperAdmin: false })).toBe("/studio");
  });
  it("keeps the destination when bouncing to sign-in", () => {
    expect(loginRedirect("/studio/abc", "?x=1")).toBe("/login?next=%2Fstudio%2Fabc%3Fx%3D1");
    expect(loginRedirect("/")).toBe("/login");
  });
});
