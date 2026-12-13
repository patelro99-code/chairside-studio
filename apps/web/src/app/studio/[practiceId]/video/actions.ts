"use server";

import { z } from "zod";
import { requirePracticeRole } from "@/lib/practice";
import { checkTestimonialWords, recordTestimonialExport } from "@/lib/testimonials";

export async function checkWordsAction(practiceId: string, words: string): Promise<string[]> {
  await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  return checkTestimonialWords(String(words).slice(0, 2000));
}

const Input = z.object({
  caseId: z.uuid(),
  channel: z.enum(["social", "in_practice"]),
  layout: z.enum(["portrait", "square", "landscape"]),
  seconds: z.number().positive().max(600),
  sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
  genuine: z.boolean(),
  words: z.string().max(2000),
});

/** Records the export as evidence (consent + attestation checked in the database), then the browser releases the file. */
export async function approveTestimonialExport(practiceId: string, raw: unknown): Promise<{ ok: boolean; message: string }> {
  await requirePracticeRole(practiceId, ["owner", "clinician"]);
  const d = Input.safeParse(raw);
  if (!d.success) return { ok: false, message: "Something about this video wasn't filled in. Check each step and try again." };
  const issues = checkTestimonialWords(d.data.words);
  if (issues.length) return { ok: false, message: issues[0] };
  const r = await recordTestimonialExport(d.data);
  return r.ok ? { ok: true, message: "Approved" } : { ok: false, message: r.message };
}
