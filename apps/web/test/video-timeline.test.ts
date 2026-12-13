import { describe, expect, it } from "vitest";
import { autoShots, coverRect, END_CARD_SECONDS, FADE, layersAt, pickMimeType, totalSeconds } from "@/lib/video/timeline";

const shots = autoShots(["a", "b", "c"], 3);

describe("video timeline", () => {
  it("adds up shots plus the end card", () => {
    expect(totalSeconds(shots)).toBe(9 + END_CARD_SECONDS);
    expect(totalSeconds(shots, false)).toBe(9);
  });

  it("shows one shot mid-way, crossfades at the joins, and ends on the card", () => {
    expect(layersAt(shots, 1.5).map((l) => l.shot)).toEqual([0]);
    const fade = layersAt(shots, 3 - FADE / 2);
    expect(fade.map((l) => l.shot)).toEqual([0, 1]);
    expect(fade[1].alpha).toBeCloseTo(0.5, 2);
    expect(layersAt(shots, 9 - 0.01).map((l) => l.shot)).toEqual([2, -1]);
    expect(layersAt(shots, 10.5)).toEqual([{ shot: -1, alpha: 1, scale: 1, dx: 0, dy: 0 }]);
    expect(layersAt(shots, 999).map((l) => l.shot)).toEqual([-1]);
  });

  it("moves the camera smoothly and never shows an edge", () => {
    const start = layersAt(shots, 0)[0];
    const end = layersAt(shots, 2.4)[0];
    expect(start.scale).toBeCloseTo(1, 5);
    expect(end.scale).toBeGreaterThan(1.05);
    // Panning shots are zoomed enough that the pan never reveals the canvas edge.
    for (let t = 3; t < 6; t += 0.1) {
      const l = layersAt(shots, t).find((x) => x.shot === 1)!;
      const r = coverRect(1080, 1920, 1080, 1920, l);
      expect(r.x).toBeLessThanOrEqual(0.001);
      expect(r.x + r.w).toBeGreaterThanOrEqual(1079.999);
    }
    expect(new Set(shots.map((s) => s.motion)).size).toBe(3);
  });

  it("prefers MP4, falls back to WebM, or reports no support", () => {
    expect(pickMimeType((t) => t.startsWith("video/mp4"))).toEqual({ mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" });
    expect(pickMimeType((t) => t === "video/mp4;codecs=avc1")).toEqual({ mime: "video/mp4;codecs=avc1", ext: "mp4" });
    expect(pickMimeType((t) => t === "video/webm;codecs=vp9")).toEqual({ mime: "video/webm;codecs=vp9", ext: "webm" });
    expect(pickMimeType(() => false)).toBeNull();
  });
});

import { channelForLayout, INTRO_SECONDS, OUTRO_SECONDS, testimonialPhase, testimonialSeconds, wrapText } from "@/lib/video/timeline";

describe("testimonial timeline", () => {
  it("runs intro, trimmed clip, then the branded end card", () => {
    expect(testimonialSeconds(5, 25)).toBeCloseTo(INTRO_SECONDS + 20 + OUTRO_SECONDS);
    expect(testimonialPhase(1, 5, 25).kind).toBe("intro");
    const mid = testimonialPhase(INTRO_SECONDS + 2, 5, 25);
    expect(mid).toMatchObject({ kind: "clip", clipTime: 7 });
    expect(testimonialPhase(INTRO_SECONDS + 21, 5, 25).kind).toBe("outro");
  });

  it("shows the name early and the quote later, never both at full strength", () => {
    for (let t = INTRO_SECONDS; t < INTRO_SECONDS + 20; t += 0.25) {
      const p = testimonialPhase(t, 0, 20);
      if (p.kind === "clip") expect(p.showName > 0.01 && p.showQuote > 0.01).toBe(false);
    }
    const early = testimonialPhase(INTRO_SECONDS + 2, 0, 20);
    const late = testimonialPhase(INTRO_SECONDS + 14, 0, 20);
    expect(early.kind === "clip" && early.showName).toBe(1);
    expect(late.kind === "clip" && late.showQuote).toBe(1);
  });

  it("maps TV to in-practice consent and wraps long quotes", () => {
    expect(channelForLayout("landscape")).toBe("in_practice");
    expect(channelForLayout("portrait")).toBe("social");
    const lines = wrapText("I finally smile in photos again and I wish I had done this years ago honestly", 10, (s) => s.length, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith("…")).toBe(true);
    expect(wrapText("Short", 100, (s) => s.length)).toEqual(["Short"]);
  });
});
