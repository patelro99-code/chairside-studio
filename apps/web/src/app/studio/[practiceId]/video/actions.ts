"use server";

import { z } from "zod";
import { signedOnProblem } from "@/lib/consent-date";
import { requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { checkClipWords } from "@/lib/testimonials";
import type { Region } from "@chairside/content";

export async function checkWordsAction(practiceId: string, words: string, patient: boolean): Promise<string[]> {
  const { practice } = await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  return checkClipWords(String(words).slice(0, 2000), practice.region as Region, Boolean(patient)).issues;
}

const Consent = z.object({
  firstName: z.string().trim().min(1).max(30),
  treatment: z.string().trim().max(40),
  channels: z.array(z.enum(["social", "web", "email", "print", "in_practice"])).min(1),
  signedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  documentSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});

const Export = z.object({
  subject: z.enum(["patient", "team", "nobody"]),
  caseId: z.uuid().nullable(),
  newPatient: Consent.nullable(),
  channel: z.enum(["social", "in_practice"]),
  layout: z.enum(["portrait", "square", "landscape"]),
  seconds: z.number().positive().max(600),
  sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
  genuine: z.boolean(),
  words: z.string().max(2000),
});

/**
 * Records consent (for a new patient) and the export as evidence; the database checks roles, consent and
 * attestation. Only then does the browser release the file.
 */
export async function approveVideoExport(practiceId: string, raw: unknown): Promise<{ ok: boolean; message: string; caseId?: string }> {
  const { practice, role } = await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  const d = Export.safeParse(raw);
  if (!d.success) return { ok: false, message: "Something about this video wasn't filled in. Check each step and try again." };
  const { issues, needsClinician } = checkClipWords(d.data.words, practice.region as Region, d.data.subject === "patient");
  if (issues.length) return { ok: false, message: issues[0] };
  if (needsClinician && role !== "owner" && role !== "clinician") return { ok: false, message: "This video makes a clinical claim or an offer, so the owner or a clinician has to export it." };
  const supabase = await createClient();
  let caseId = d.data.caseId;
  if (d.data.subject === "patient" && !caseId) {
    const c = d.data.newPatient;
    if (!c) return { ok: false, message: "Record the patient's consent first." };
    const dateProblem = signedOnProblem(c.signedOn);
    if (dateProblem) return { ok: false, message: dateProblem };
    const { data, error } = await supabase.rpc("quick_testimonial_consent", {
      p_practice_id: practiceId,
      p_first_name: c.firstName,
      p_treatment: c.treatment,
      p_channels: c.channels,
      p_signed_on: c.signedOn,
      p_expires_on: null,
      p_document_sha256: c.documentSha256,
    });
    if (error) return { ok: false, message: error.message };
    caseId = data as string;
  }
  const { error } = await supabase.rpc("record_testimonial_export", {
    p_practice_id: practiceId,
    p_subject: d.data.subject,
    p_case_id: d.data.subject === "patient" ? caseId : null,
    p_channel: d.data.channel,
    p_layout: d.data.layout,
    p_seconds: Math.round(d.data.seconds * 10) / 10,
    p_source_sha256: d.data.sourceSha256,
    p_genuine: d.data.genuine,
  });
  if (error) return { ok: false, message: error.message, caseId: caseId ?? undefined };
  return { ok: true, message: "Approved", caseId: caseId ?? undefined };
}
