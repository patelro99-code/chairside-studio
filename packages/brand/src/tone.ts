/** Heuristic tone-of-voice analysis of a practice's own copy (sandbox analyser). */

export interface ToneProfile {
  formality: "friendly" | "warm_professional" | "formal";
  reading_age: number;
  person: "we" | "i" | "third";
  spelling: "en-GB" | "en-US";
  exclamation_rate: number;
  do: string[];
  avoid: string[];
}

const GB = /\b(colour|centre|favourite|anaesthe|orthodontic? practitioner|organis|specialis|behaviour|enquir|programme|paediatric|aesthetic)\w*/gi;
const US = /\b(color|center|favorite|anesthe|organiz|specializ|behavior|inquir|pediatric|esthetic)\w*/gi;

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

export function analyseTone(copy: string, fallbackSpelling: "en-GB" | "en-US" = "en-GB"): ToneProfile {
  const text = copy.replace(/\s+/g, " ").trim();
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) ?? []).length);
  const words = text.match(/[A-Za-z']+/g) ?? [];
  const wordCount = Math.max(1, words.length);
  const syl = words.reduce((s, w) => s + syllables(w), 0);

  // Flesch-Kincaid grade -> UK reading age (grade + 5), clamped to a sensible patient range.
  const grade = 0.39 * (wordCount / sentences) + 11.8 * (syl / wordCount) - 15.59;
  const readingAge = Math.round(Math.min(18, Math.max(9, grade + 5)));

  const lower = ` ${text.toLowerCase()} `;
  const we = (lower.match(/\b(we|our|us)\b/g) ?? []).length;
  const i = (lower.match(/\b(i|my|me)\b/g) ?? []).length;
  const you = (lower.match(/\b(you|your)\b/g) ?? []).length;
  const exclamations = (text.match(/!/g) ?? []).length;
  const exclamationRate = exclamations / sentences;
  const contractions = (text.match(/\b\w+'(s|re|ll|ve|d|t)\b/gi) ?? []).length / wordCount;

  const formality: ToneProfile["formality"] =
    exclamationRate > 0.25 || contractions > 0.03 ? "friendly" : you / wordCount > 0.03 || we > 0 ? "warm_professional" : "formal";

  const gb = (text.match(GB) ?? []).length;
  const us = (text.match(US) ?? []).length;

  return {
    formality,
    reading_age: readingAge,
    person: we >= i && we > 0 ? "we" : i > we ? "i" : "third",
    spelling: gb > us ? "en-GB" : us > gb ? "en-US" : fallbackSpelling,
    exclamation_rate: Math.round(exclamationRate * 100) / 100,
    do: ["explain the why", "invite questions", "use plain words"],
    avoid: [
      "guarantees",
      "pressure to book",
      "superlatives",
      ...(exclamationRate > 0.25 ? ["more than one exclamation mark per post"] : []),
    ],
  };
}
