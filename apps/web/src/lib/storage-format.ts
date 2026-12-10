/** Pure display helpers for the Storage console (unit-tested). */

export function formatBytes(n: number | null): string {
  if (n === null) return "–";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

/** Used/total → percentage (null when the provider reports no fixed limit). */
export function quotaPercent(used: number | null, total: number | null): number | null {
  if (used === null || !total) return null;
  return Math.min(100, Math.round((used / total) * 100));
}

export const FEED_STEPS = ["new", "cleaned", "classified", "paired", "done"] as const;

/** Position of a job in the pipeline; -1 for failed. */
export function stepIndex(status: string): number {
  return status === "failed" ? -1 : FEED_STEPS.indexOf(status as (typeof FEED_STEPS)[number]);
}
