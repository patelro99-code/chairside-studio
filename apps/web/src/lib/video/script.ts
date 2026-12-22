import { framesFor, type ContentBody, type ContentFormat } from "@chairside/content";

/** The words of a design, scene by scene, as read out in its video. */
export function videoScript(format: ContentFormat, body: ContentBody): string {
  return framesFor(format, body)
    .slice(0, 8)
    .map((f) => [f.heading, f.body].filter(Boolean).join(". "))
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 1000);
}
