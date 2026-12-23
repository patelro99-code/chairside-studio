/** What Arc can truthfully say about where a draft's words came from. It claims evidence only when sources are recorded. */

export const writtenBy = (engine: string, edited = false) =>
  edited ? "edited by your team" : engine.startsWith("bedrock") ? "written by the AI writer" : engine === "extractive" ? "taken from the knowledge base" : "written from Arc's built-in library";

export function sourceNote(engine: string, category: string | null, citations: number, edited: { name: string; at: string } | null = null): string {
  // Once a person has changed the words, nothing Arc knew about the first version still holds.
  if (edited) return `Edited by ${edited.name} on ${new Date(edited.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" })}. Not Arc's library wording. Check every fact.`;
  if (citations > 0) return `${engine === "extractive" ? "Taken" : "Written"} from ${citations} ${citations === 1 ? "passage" : "passages"} in Arc's knowledge base. Check the facts before you approve it.`;
  if (engine === "library" && !category) return "Everyday wording about your practice, with no clinical facts in it. Check that it's true for you.";
  if (engine === "library") return "Written from Arc's built-in library. No source is recorded for this wording, so a clinician should check the facts before approving it.";
  return "Written by the AI writer from general knowledge. No source is recorded, so check every fact before you approve it.";
}
