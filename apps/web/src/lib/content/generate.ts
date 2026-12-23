import "server-only";
import {
  buildPrompt,
  citationsFrom,
  contactLine,
  FORMATS,
  CATEGORIES,
  everydayDraft,
  enabledRegions,
  extractiveDraft,
  isDocumentFormat,
  LIBRARY,
  generalPrompt,
  libraryDraft,
  parseDraft,
  scrubInternalRefs,
  sticksToTopic,
  subjectOf,
  withContact,
  withImplantRisks,
  type Aesthetic,
  type Category,
  type Citation,
  type ContentBody,
  type ContentFormat,
  type Region,
  type SourcePassage,
} from "@chairside/content";
import { spend } from "@/lib/ai-spend";
import { searchKnowledgeBase } from "@/lib/kb/pipeline";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPracticeBits, runCompliance } from "./context";
import { pictureAlt } from "./draft-text";
import { completeJson, llmConfigured } from "./llm";

export type Engine = "bedrock" | "extractive" | "library" | "bedrock_general";

export class GenerateError extends Error {}

/** Said instead of writing about something else. */
export const cantWrite = (topic: string) =>
  `Arc can't write about \u201c${topic.slice(0, 80)}\u201d yet, so it hasn't made a draft. The built-in library covers ${CATEGORIES.map((c) => LIBRARY[c].label.toLowerCase()).join(", ")}, your team, nervous patients, opening hours, finding you, jobs and community news. Connecting the AI writer lets it write about anything.`;

/**
 * Silent two-tier evidence engine.
 *  Tier 1: private seminar knowledge base (if any passage matches the topic).
 *  Tier 2: mainstream UK guidance — Claude (live) or the curated evidence library (sandbox).
 * If neither can write about what was asked, it says so. It never writes about something else instead.
 */
export async function draftBody(p: {
  format: ContentFormat;
  topic: string;
  category?: Category;
  audience: "patients" | "referring_dentists";
  practiceName: string;
  voice: Record<string, unknown>;
  seed: string;
  callToAction?: string;
  /** A photo goes with it. */
  hasPhoto?: boolean;
  /** Whose allowance and cost ceiling pays for the AI call. At the ceiling, drafts come from the built-in library. */
  practiceId: string;
  userId?: string | null;
}): Promise<{ body: ContentBody; engine: Engine; citations: Citation[]; category: Category | null }> {
  const subject = p.category ? { category: p.category, everyday: null } : subjectOf(p.topic);
  const category = subject?.category ?? null;
  const everyday = subject?.everyday ?? null;
  // The number goes in now, so it's read and approved with the rest. The database read is by the practice's own id.
  const { data: contact } = await createAdminClient().from("practices").select("public_phone").eq("id", p.practiceId).maybeSingle();
  const phone = (contact?.public_phone as string | null | undefined) ?? null;
  const cta = p.callToAction ?? (p.audience === "patients" ? contactLine({ format: p.format, phone }) : undefined);
  const finish = (b: ContentBody): ContentBody => {
    const body = cta ? withContact(b, cta, FORMATS[p.format].captionLimit) : b;
    return p.format === "leaflet" && category === "implants" ? withImplantRisks(body) : body;
  };
  const write = (pr: { system: string; user: string }) => spend({ practiceId: p.practiceId, kind: "text", provider: "bedrock", cost: "text", actor: p.userId }, () => completeJson(pr.system, pr.user));
  let matches: Awaited<ReturnType<typeof searchKnowledgeBase>> = [];
  // Seminar notes have nothing to say about the reception team, so a post about them never draws on clinical passages.
  if (!everyday) try {
    matches = await searchKnowledgeBase(p.topic, { matchCount: 6, minSimilarity: llmConfigured() ? 0.35 : 0.3 });
  } catch (err) {
    console.warn("knowledge base unavailable, using Tier 2", (err as Error).message);
  }

  if (matches.length) {
    const sources: SourcePassage[] = matches.map((m) => ({ documentTitle: m.document_title, heading: m.heading, content: m.content, location: m.location, evidenceLevel: m.evidence_level }));
    const req = {
      format: p.format,
      topic: p.topic,
      audience: p.audience,
      sources,
      practiceName: p.practiceName,
      callToAction: cta,
      phone,
      voice: {
        formality: p.voice.formality as string,
        person: p.voice.person as string,
        spelling: p.voice.spelling as string,
        readingAge: p.voice.reading_age as number,
        do: p.voice.do as string[],
        avoid: p.voice.avoid as string[],
      },
    };
    if (llmConfigured()) {
      try {
        const pr = buildPrompt(req);
        const body = parseDraft(await write(pr), p.format);
        if (!sticksToTopic(p.topic, body)) throw new Error("wrote about something else");
        return { body: finish(body), engine: "bedrock", citations: citationsFrom(sources), category };
      } catch (err) {
        console.error("Tier 1 LLM failed", (err as Error).message);
      }
    }
    const extractive = extractiveDraft(req);
    // Extractive drafts need enough usable sentences; otherwise fall through to Tier 2.
    if (sticksToTopic(p.topic, { ...extractive, title: "", hook: "", caption: "", frames: extractive.frames.slice(1) }) && (extractive.frames.filter((f) => f.body).length >= 3 || (isDocumentFormat(p.format) && extractive.sections.length >= 2))) {
      return { body: finish(extractive), engine: "extractive", citations: citationsFrom(sources), category };
    }
  }

  if (llmConfigured()) {
    try {
      const pr = generalPrompt({ format: p.format, topic: p.topic, practiceName: p.practiceName, callToAction: cta });
      const body = parseDraft(await write(pr), p.format);
      if (!sticksToTopic(p.topic, body)) throw new Error("wrote about something else");
      return { body: finish(body), engine: "bedrock_general", citations: [], category };
    } catch (err) {
      console.error("Tier 2 LLM failed, using library", (err as Error).message);
    }
  }
  if (everyday) return { body: everydayDraft({ format: p.format, topic: p.topic, kind: everyday, practiceName: p.practiceName, callToAction: p.callToAction, phone, hasPhoto: p.hasPhoto }), engine: "library", citations: [], category: null };
  if (!category) throw new GenerateError(cantWrite(p.topic));
  return {
    body: libraryDraft({ format: p.format, category, practiceName: p.practiceName, seed: p.seed, audience: p.audience, topic: p.topic, phone, callToAction: p.callToAction }),
    engine: "library",
    citations: [],
    category,
  };
}

export interface GenerateInput {
  practiceId: string;
  userId: string | null;
  format: ContentFormat;
  topic: string;
  audience: "patients" | "referring_dentists";
  paperSize: "A4" | "A5" | "LETTER" | null;
  mediaAssetIds: string[];
  clinicianIds: string[];
  callToAction?: string;
  category?: Category;
  origin?: "manual" | "autopilot" | "command";
  aesthetic?: Aesthetic | null;
  commandId?: string | null;
  plannedFor?: Date | null;
  shortLinkId?: string | null;
  batchId?: string | null;
  seed?: string;
  /** Campaign kit membership (Phase 4). */
  kitId?: string | null;
  caseId?: string | null;
  beforeAfter?: boolean;
  /** Reshape the draft before compliance (kit cover, risks frame…). */
  shape?: (body: ContentBody) => ContentBody;
  /** Topic override for drafting while keeping a display topic. */
  draftTopic?: string;
}

export async function generateContent(input: GenerateInput): Promise<string> {
  const { practice, brand } = await loadPracticeBits(input.practiceId);
  const region = practice.region as Region;
  if (!enabledRegions(process.env.REGION_MODULES).includes(region)) {
    throw new GenerateError(`Content generation for the ${region.toUpperCase()} region isn't enabled yet.`);
  }
  const { body: drafted, engine, citations, category } = await draftBody({
    format: input.format,
    topic: input.draftTopic ?? input.topic,
    category: input.category,
    audience: input.audience,
    practiceName: practice.name,
    voice: (brand.tone_of_voice ?? {}) as Record<string, unknown>,
    seed: input.seed ?? `${input.practiceId}:${Date.now()}`,
    callToAction: input.callToAction,
    hasPhoto: input.mediaAssetIds.length > 0,
    practiceId: input.practiceId,
    userId: input.userId,
  });

  let body = scrubInternalRefs(drafted);
  if (input.shape) body = input.shape(body);
  // A single-picture post is described by the words drawn on it.
  if (input.format === "social_post") body = { ...body, altText: pictureAlt(input.format, body) };
  body.frames = body.frames.map((f, i) => ({ ...f, imageAssetId: input.mediaAssetIds.length ? input.mediaAssetIds[i % input.mediaAssetIds.length] : null }));

  const compliance = await runCompliance({ practice_id: input.practiceId, region, body, media_asset_ids: input.mediaAssetIds, clinician_ids: input.clinicianIds, case_id: input.caseId ?? null, before_after: input.beforeAfter, format: input.format, aesthetic: input.aesthetic ?? null, short_link_id: input.shortLinkId ?? null });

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
      citations,
      compliance,
      compliance_passed: compliance.passed,
      override_theme: false,
      media_asset_ids: input.mediaAssetIds,
      clinician_ids: input.clinicianIds,
      origin: input.origin ?? "manual",
      category,
      autopilot_batch_id: input.batchId ?? null,
      aesthetic: input.aesthetic ?? null,
      command_id: input.commandId ?? null,
      planned_for: input.plannedFor?.toISOString() ?? null,
      short_link_id: input.shortLinkId ?? null,
      kit_id: input.kitId ?? null,
      case_id: input.caseId ?? null,
    })
    .select("id")
    .single();
  if (error || !data) throw new GenerateError(error?.message ?? "Couldn't save the draft.");
  return data.id;
}
