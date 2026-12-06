import "server-only";
import { buildPrompt, citationsFrom, enabledRegions, extractiveDraft, parseDraft, type ContentBody, type ContentFormat, type DraftRequest, type Region, type SourcePassage } from "@chairside/content";
import { searchKnowledgeBase } from "@/lib/kb/pipeline";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPracticeBits, runCompliance } from "./context";
import { completeJson, llmConfigured } from "./llm";

export interface GenerateInput {
  practiceId: string;
  userId: string;
  format: ContentFormat;
  topic: string;
  audience: "patients" | "referring_dentists";
  paperSize: "A4" | "A5" | "LETTER" | null;
  mediaAssetIds: string[];
  clinicianIds: string[];
  callToAction?: string;
}

export class GenerateError extends Error {}

export async function generateContent(input: GenerateInput): Promise<string> {
  const { practice, brand } = await loadPracticeBits(input.practiceId);
  const region = practice.region as Region;
  if (!enabledRegions(process.env.REGION_MODULES).includes(region)) {
    throw new GenerateError(`Content generation for the ${region.toUpperCase()} region isn't enabled yet.`);
  }

  const matches = await searchKnowledgeBase(input.topic, { matchCount: 6, minSimilarity: 0.15 });
  if (!matches.length) {
    throw new GenerateError("No seminar material matches this topic yet. Try a broader topic, or ask your administrator to add material on it.");
  }
  const sources: SourcePassage[] = matches.map((m) => ({
    documentTitle: m.document_title,
    heading: m.heading,
    content: m.content,
    location: m.location,
    evidenceLevel: m.evidence_level,
  }));
  const tone = (brand.tone_of_voice ?? {}) as Record<string, unknown>;
  const req: DraftRequest = {
    format: input.format,
    topic: input.topic,
    audience: input.audience,
    sources,
    practiceName: practice.name,
    callToAction: input.callToAction,
    voice: {
      formality: tone.formality as string,
      person: tone.person as string,
      spelling: tone.spelling as string,
      readingAge: tone.reading_age as number,
      do: tone.do as string[],
      avoid: tone.avoid as string[],
    },
  };

  let body: ContentBody;
  let engine: "bedrock" | "extractive" = "extractive";
  if (llmConfigured()) {
    try {
      const p = buildPrompt(req);
      body = parseDraft(await completeJson(p.system, p.user), input.format);
      engine = "bedrock";
    } catch (err) {
      console.error("LLM draft failed, using extractive", (err as Error).message);
      body = extractiveDraft(req);
    }
  } else {
    body = extractiveDraft(req);
  }

  // Attach photos to frames in order (only confirmed-anonymised or vault assets are accepted upstream).
  body.frames = body.frames.map((f, i) => ({ ...f, imageAssetId: input.mediaAssetIds[i % Math.max(1, input.mediaAssetIds.length)] ?? null }));

  const compliance = await runCompliance({
    practice_id: input.practiceId,
    region,
    body,
    media_asset_ids: input.mediaAssetIds,
    clinician_ids: input.clinicianIds,
  });

  const { data, error } = await createAdminClient()
    .from("content_items")
    .insert({
      practice_id: input.practiceId,
      created_by: input.userId,
      format: input.format,
      paper_size: input.format === "leaflet" ? input.paperSize ?? (practice.region === "us" ? "LETTER" : "A4") : null,
      audience: input.audience,
      topic: input.topic,
      region,
      engine,
      body,
      citations: citationsFrom(sources),
      compliance,
      compliance_passed: compliance.passed,
      override_theme: false,
      media_asset_ids: input.mediaAssetIds,
      clinician_ids: input.clinicianIds,
    })
    .select("id")
    .single();
  if (error || !data) throw new GenerateError(error?.message ?? "Couldn't save the draft.");
  return data.id;
}
