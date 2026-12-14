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

import { captionAt, chunkCaptions, mapCaptions, sequencePhase, sequenceSeconds } from "@/lib/video/timeline";

describe("multi-clip sequences", () => {
  const clips = [
    { start: 2, end: 6 },
    { start: 10, end: 13 },
  ];
  it("plays clips back to back between intro and outro", () => {
    expect(sequenceSeconds(clips)).toBeCloseTo(INTRO_SECONDS + 7 + OUTRO_SECONDS);
    expect(sequencePhase(INTRO_SECONDS + 1, clips)).toMatchObject({ kind: "clip", index: 0, clipTime: 3 });
    expect(sequencePhase(INTRO_SECONDS + 5, clips)).toMatchObject({ kind: "clip", index: 1, clipTime: 11, outStart: INTRO_SECONDS + 4 });
    expect(sequencePhase(INTRO_SECONDS + 7.5, clips).kind).toBe("outro");
  });
  it("matches the single-clip timeline", () => {
    for (const t of [0.5, 3, 9, 20]) {
      const a = testimonialPhase(t, 1, 12);
      const b = sequencePhase(t, [{ start: 1, end: 12 }]);
      expect(b.kind).toBe(a.kind);
      if (a.kind === "clip" && b.kind === "clip") expect(b.clipTime).toBeCloseTo(a.clipTime);
    }
  });
});

describe("captions", () => {
  const clips = [
    { start: 2, end: 6 },
    { start: 10, end: 13 },
  ];
  it("maps transcript times onto the edit and drops trimmed speech", () => {
    const caps = mapCaptions(
      [
        [
          { start: 0, end: 1.5, text: "cut away" },
          { start: 2.5, end: 4, text: "I was nervous" },
        ],
        [{ start: 11, end: 12, text: "now I smile" }],
      ],
      clips,
    );
    expect(caps).toEqual([
      { start: INTRO_SECONDS + 0.5, end: INTRO_SECONDS + 2, text: "I was nervous" },
      { start: INTRO_SECONDS + 5, end: INTRO_SECONDS + 6, text: "now I smile" },
    ]);
    expect(captionAt(INTRO_SECONDS + 1, caps)).toBe("I was nervous");
    expect(captionAt(INTRO_SECONDS + 3, caps)).toBeNull();
  });
  it("splits long lines into short timed chunks", () => {
    const c = chunkCaptions([{ start: 0, end: 4, text: "one two three four five six seven eight" }], 4);
    expect(c).toEqual([
      { start: 0, end: 2, text: "one two three four" },
      { start: 2, end: 4, text: "five six seven eight" },
    ]);
  });
});
