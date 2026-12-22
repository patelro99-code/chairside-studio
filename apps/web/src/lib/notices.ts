import "server-only";
import { createClient as createStandaloneClient } from "@supabase/supabase-js";
import { compliantBody, compliantLanding, FORMATS, ruleIsStale, type ComplianceResult, type ContentBody, type ContentFormat, type Finding, type LandingContent, type Rating, type Region } from "@chairside/content";
import { runCompliance, ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { checkLanding, practiceFacts } from "@/lib/enquiries";
import { publicEnv } from "@/lib/env";
import { plain } from "@/lib/signoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Legal notices: what the person sees, and the three things they can do about one. */

export type Subject = { itemId: string; pageId?: undefined } | { pageId: string; itemId?: undefined };

export interface NoticeView {
  rating: Rating;
  /** False = a protected rule is broken; nobody can sign that away. */
  passed: boolean;
  findings: Array<Finding & { stale: boolean }>;
  signoff: string[];
  fingerprint: string;
  region: string;
  declaration: { id: number; label: string; body: string; draft: boolean };
  /** Why signing is switched off here (country or practice rule). */
  locked: string | null;
  signed: { id: string; name: string; at: string } | null;
}

export interface DecisionRow {
  id: string;
  kind: "signed" | "switched" | "withdrawn";
  rating: Rating;
  region: string;
  signer_name: string | null;
  created_at: string;
  declaration_id: number | null;
  declaration_text: string | null;
  notices: { findings?: Finding[] };
  draft: Record<string, unknown>;
  fingerprint: string;
  supersedes: string | null;
  reason: string | null;
  item_id: string | null;
  page_id: string | null;
}
const DECISION_COLUMNS = "id, kind, rating, region, signer_name, created_at, declaration_id, declaration_text, notices, draft, fingerprint, supersedes, reason, item_id, page_id";

async function loadRow(practiceId: string, s: Subject) {
  const supabase = await createClient();
  const { data } = s.itemId
    ? await supabase.from("content_items").select("id, status, compliance, notice_rating, checked_fingerprint, checked_region").eq("id", s.itemId).eq("practice_id", practiceId).maybeSingle()
    : await supabase.from("landing_pages").select("id, status, compliance, notice_rating, checked_fingerprint, checked_region").eq("id", s.pageId!).eq("practice_id", practiceId).maybeSingle();
  return data as { id: string; status: string; compliance: ComplianceResult; notice_rating: Rating | null; checked_fingerprint: string; checked_region: string | null } | null;
}

/** Drafts made before notices existed, or checked for another country, are checked again when opened. */
async function recheck(practiceId: string, s: Subject) {
  const db = createAdminClient();
  if (s.itemId) {
    const { data } = await db.from("content_items").select(ITEM_COLUMNS).eq("id", s.itemId).eq("practice_id", practiceId).single();
    const compliance = await runCompliance(data as ContentItemRow);
    await db.from("content_items").update({ compliance, compliance_passed: compliance.passed }).eq("id", s.itemId);
  } else {
    const { data } = await db.from("landing_pages").select("content").eq("id", s.pageId!).eq("practice_id", practiceId).single();
    const compliance = checkLanding(data!.content as LandingContent, await practiceFacts(practiceId));
    await db.from("landing_pages").update({ compliance, compliance_passed: compliance.passed }).eq("id", s.pageId!);
  }
}

export async function loadNotice(practiceId: string, s: Subject): Promise<NoticeView | null> {
  const supabase = await createClient();
  let row = await loadRow(practiceId, s);
  if (!row) return null;
  const { data: practice } = await supabase.from("practices").select("name, region").eq("id", practiceId).single();
  if (row.status !== "approved" && row.status !== "archived" && (!row.notice_rating || row.checked_region !== practice!.region)) {
    await recheck(practiceId, s);
    row = (await loadRow(practiceId, s))!;
  }
  const [{ data: decl }, { data: country }, { data: own }, { data: decisions }] = await Promise.all([
    supabase.from("notice_declarations").select("id, button_label, body, legal_status").order("id", { ascending: false }).limit(1).single(),
    supabase.from("notice_region_policy").select("red_policy").eq("region", practice!.region).maybeSingle(),
    supabase.from("practice_notice_policy").select("block_red, block_amber").eq("practice_id", practiceId).maybeSingle(),
    supabase.from("notice_decisions").select("id, kind, rating, fingerprint, region, signer_name, created_at, supersedes").eq(s.itemId ? "item_id" : "page_id", s.itemId ?? s.pageId!).order("seq", { ascending: false }),
  ]);
  const withdrawn = new Set((decisions ?? []).filter((d) => d.kind === "withdrawn").map((d) => d.supersedes));
  const rating = row.notice_rating ?? "amber";
  const sig = (decisions ?? []).find((d) => d.kind === "signed" && d.fingerprint === row!.checked_fingerprint && d.region === row!.checked_region && (d.rating === rating || d.rating === "red") && !withdrawn.has(d.id));
  const locked =
    rating === "red" && s.pageId
      ? "A web page can only be published, and Arc never publishes red items."
      : rating === "red" && country?.red_policy !== "export"
        ? "Red items are blocked for your country."
        : rating === "red" && own?.block_red
          ? "Your practice has chosen to block red items."
          : rating === "amber" && own?.block_amber
            ? "Your practice has chosen to block amber items."
            : null;
  const c = row.compliance;
  return {
    rating,
    passed: c.passed,
    findings: (c.findings ?? []).map((f) => ({ ...f, stale: f.source ? ruleIsStale(f.source.checkedOn) : false })),
    signoff: c.signoff ?? [],
    fingerprint: row.checked_fingerprint,
    region: practice!.region as string,
    declaration: { id: decl!.id as number, label: decl!.button_label as string, body: (decl!.body as string).replaceAll("[practice]", practice!.name as string), draft: decl!.legal_status !== "solicitor_approved" },
    locked,
    signed: sig ? { id: sig.id as string, name: sig.signer_name as string, at: sig.created_at as string } : null,
  };
}

export async function decisionHistory(practiceId: string, s?: Subject): Promise<DecisionRow[]> {
  let q = (await createClient()).from("notice_decisions").select(DECISION_COLUMNS).eq("practice_id", practiceId).order("seq", { ascending: false }).limit(100);
  if (s?.itemId) q = q.eq("item_id", s.itemId);
  if (s?.pageId) q = q.eq("page_id", s.pageId);
  return ((await q).data ?? []) as unknown as DecisionRow[];
}

type Change = { from: string; to: string };
const diff = (a: string[], b: string[]): Change[] => a.map((from, i) => ({ from, to: b[i] ?? "" })).filter((c) => c.from.trim() !== c.to.trim());
const itemStrings = (b: ContentBody) => [b.title, b.hook, b.caption, ...b.frames.flatMap((f) => [f.heading, f.body]), ...b.sections.flatMap((x) => [x.heading, x.body]), b.callToAction, b.altText, (b.hashtags ?? []).join(" ")];
const pageStrings = (c: LandingContent) => [c.headline, c.intro, ...c.sections.flatMap((x) => [x.heading, x.body]), ...c.faqs.flatMap((f) => [f.q, f.a]), c.cta];

/** Works out the compliant version. With `apply`, records the old draft first and then saves the new one. */
export async function switchToCompliant(practiceId: string, s: Subject, apply: boolean): Promise<{ changes: Change[]; rating: Rating; passed: boolean; left: string[] }> {
  const db = createAdminClient();
  const facts = await practiceFacts(practiceId);
  let changes: Change[];
  let compliance: ComplianceResult;
  let save: () => Promise<{ error: { message: string } | null }>;
  if (s.itemId) {
    const { data } = await db.from("content_items").select(ITEM_COLUMNS).eq("id", s.itemId).eq("practice_id", practiceId).single();
    const item = data as ContentItemRow;
    const now = await runCompliance(item);
    const body = compliantBody(item.body, facts.region, now.findings.some((f) => f.rule === "uk.risk_balance"), FORMATS[item.format as ContentFormat].captionLimit || 2200);
    changes = diff(itemStrings(item.body), itemStrings(body));
    compliance = await runCompliance({ ...item, body });
    save = async () => db.from("content_items").update({ body, compliance, compliance_passed: compliance.passed, status: "draft" }).eq("id", s.itemId!);
  } else {
    const { data } = await db.from("landing_pages").select("content").eq("id", s.pageId!).eq("practice_id", practiceId).neq("status", "approved").single();
    if (!data) throw new Error("Return the page to draft first.");
    const before = data.content as LandingContent;
    const content = compliantLanding(before, facts.region as Region);
    changes = diff(pageStrings(before), pageStrings(content));
    compliance = checkLanding(content, facts);
    save = async () => db.from("landing_pages").update({ content, compliance, compliance_passed: compliance.passed, status: "draft" }).eq("id", s.pageId!);
  }
  if (apply && changes.length) {
    const { error } = await (await createClient()).rpc("record_notice_switch", { p_item_id: s.itemId ?? null, p_page_id: s.pageId ?? null });
    if (error) throw new Error(plain(error.message));
    const saved = await save();
    if (saved.error) throw new Error(plain(saved.error.message));
  }
  return { changes, rating: compliance.rating, passed: compliance.passed, left: compliance.findings.filter((f) => f.rating !== "green").map((f) => f.fix ?? f.message) };
}

/**
 * Signs as the practice owner. The password is checked by a separate sign-in that is never stored: its token
 * proves to the database that the password was entered in the last few minutes.
 */
export async function signNotice(s: Subject, p: { fingerprint: string; declarationId: number; name: string; password: string; userId: string; email: string }): Promise<string | null> {
  const once = createStandaloneClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await once.auth.signInWithPassword({ email: p.email, password: p.password });
  if (error || data.user?.id !== p.userId) return "That password isn't right.";
  try {
    const r = await once.rpc("sign_notice", { p_item_id: s.itemId ?? null, p_page_id: s.pageId ?? null, p_fingerprint: p.fingerprint, p_declaration_id: p.declarationId, p_name: p.name });
    return r.error ? plain(r.error.message) : null;
  } finally {
    await once.auth.signOut({ scope: "local" });
  }
}
