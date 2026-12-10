import { describe, expect, it } from "vitest";
import { mappingHealth } from "../src/lib/cloud-health";

const now = Date.parse("2026-12-10T12:00:00Z");
const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

describe("folder mapping health (matches public.folder_mapping_health)", () => {
  it("is green when synced recently with no errors", () => {
    expect(mappingHealth({ enabled: true, last_synced_at: at(4), last_error: null }, "active", now)).toBe("green");
  });
  it("turns amber when the last sync is over 30 minutes old", () => {
    expect(mappingHealth({ enabled: true, last_synced_at: at(31), last_error: null }, "active", now)).toBe("amber");
  });
  it("is red on a sync error or a connection that needs reconnecting", () => {
    expect(mappingHealth({ enabled: true, last_synced_at: at(1), last_error: "401" }, "active", now)).toBe("red");
    expect(mappingHealth({ enabled: true, last_synced_at: at(1), last_error: null }, "needs_reconnect", now)).toBe("red");
    expect(mappingHealth({ enabled: true, last_synced_at: at(1), last_error: null }, "revoked", now)).toBe("red");
  });
  it("is pending before the first sync and paused when disabled", () => {
    expect(mappingHealth({ enabled: true, last_synced_at: null, last_error: null }, "active", now)).toBe("pending");
    expect(mappingHealth({ enabled: false, last_synced_at: null, last_error: "x" }, "revoked", now)).toBe("paused");
  });
});
