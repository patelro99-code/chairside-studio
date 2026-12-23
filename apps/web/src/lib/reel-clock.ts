/** The homepage Reel moves only when someone can see it and nobody has paused it. */
export function shouldPlay(p: { paused: boolean; onScreen: boolean; tabVisible: boolean }): boolean {
  return !p.paused && p.onScreen && p.tabVisible;
}

/** Counts only the seconds actually played, so the Reel carries on from where it stopped. */
export function reelClock(start = 0) {
  let played = start;
  let since: number | null = null;
  return {
    play(now: number) {
      since ??= now;
    },
    stop(now: number) {
      if (since !== null) played += (now - since) / 1000;
      since = null;
    },
    seconds: (now: number) => played + (since === null ? 0 : (now - since) / 1000),
  };
}
