import Link from "next/link";
import { AESTHETICS, FORMATS, framesFor, type ContentBody, type ContentFormat } from "@chairside/content";
import { workspaceFlags } from "@/lib/billing";
import { PROVIDERS, source } from "@/lib/media/connections";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { AssetCard, type CardItem } from "./asset-card";
import { CommandBar, type Chip } from "./command-bar";
import { PhotoCheck } from "./photo-check";
import { SettingsDrawer } from "./settings-drawer";

export const dynamic = "force-dynamic";
// Commands can draft several assets (and call the model) in one request.
export const maxDuration = 300;

const CHIPS: Chip[] = [
  { icon: "🦷", label: "Implant Education Pack", gradient: "from-teal-500 to-cyan-500", prompt: "Implant education pack: an Instagram carousel, a story, a waiting-room TV slide and an A5 leaflet explaining dental implants using our latest implant photos." },
  { icon: "📺", label: "Waiting-Room TV Loop", gradient: "from-indigo-500 to-violet-500", prompt: "A waiting-room TV slide loop about healthy gums and regular check-ups with a QR code." },
  { icon: "✨", label: "Smile Makeover Carousel", gradient: "from-fuchsia-500 to-rose-500", prompt: "A vibrant before and after carousel about composite bonding using our latest bonding photos." },
  { icon: "💌", label: "Patient Newsletter + QR", gradient: "from-amber-500 to-orange-500", prompt: "A patient newsletter about professional teeth whitening with a QR code matching our website." },
  { icon: "🌿", label: "Week of Goodwill Posts", gradient: "from-emerald-500 to-teal-500", prompt: "A week of goodwill posts about gum health, scheduled Mon/Wed/Fri at 6pm." },
  { icon: "👨‍👩‍👧", label: "Family Reception Flyer", gradient: "from-sky-500 to-blue-600", prompt: "A warm A5 reception flyer about preventive care and check-ups for families." },
];

const ASPECT: Record<ContentFormat, string> = {
  social_post: "aspect-[4/5]",
  carousel: "aspect-[4/5]",
  story: "aspect-[9/16]",
  reel: "aspect-[9/16]",
  tv_video: "aspect-video",
  leaflet: "aspect-[4/5]",
  newsletter: "aspect-[4/5]",
};

interface Row {
  id: string;
  format: ContentFormat;
  topic: string;
  status: string;
  compliance_passed: boolean;
  compliance: { findings?: Array<{ severity: string; message: string }> };
  planned_for: string | null;
  aesthetic: keyof typeof AESTHETICS | null;
  command_id: string | null;
  origin: string;
  short_link_id: string | null;
  updated_at: string;
  body: ContentBody;
}

export default async function StudioHome({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice, role, userId } = await requirePractice(practiceId);
  const supabase = await createClient();
  const isOwner = role === "owner" || role === "super_admin";
  const isClinical = isOwner || role === "clinician";

  const [{ data: items }, { data: commands }, { data: posts }, { data: extra }, { data: watch }, { data: conns }, { data: toCheck }, { count: clinicianCount }, { data: profile }, flags] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, format, topic, status, compliance_passed, compliance, planned_for, aesthetic, command_id, origin, short_link_id, updated_at, body")
      .eq("practice_id", practiceId)
      .neq("status", "archived")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("studio_commands").select("id, prompt, origin, status, error, created_at").eq("practice_id", practiceId).order("created_at", { ascending: false }).limit(8),
    supabase.from("scheduled_posts").select("content_item_id, scheduled_for, status").eq("practice_id", practiceId).in("status", ["queued", "published"]),
    supabase.from("practices").select("autopilot_weekly, autopilot_mode").eq("id", practiceId).single(),
    supabase.from("practice_watch_folders").select("folder_name, provider, last_synced_at, last_error, auto_detected").eq("practice_id", practiceId).maybeSingle(),
    supabase.from("media_connections").select("provider").eq("practice_id", practiceId).eq("user_id", userId),
    isClinical
      ? supabase.from("media_assets").select("id").eq("practice_id", practiceId).eq("status", "ready").eq("bucket", "clinical-media").eq("anonymisation_status", "needs_review").order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: [] as { id: string }[] }),
    supabase.from("practice_clinicians").select("id", { count: "exact", head: true }).eq("practice_id", practiceId).eq("active", true),
    supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
    workspaceFlags(practiceId),
  ]);

  const scheduled = new Map((posts ?? []).map((p) => [p.content_item_id as string, p.scheduled_for as string]));
  const connected = new Set((conns ?? []).map((c) => c.provider));
  const rows = (items ?? []) as Row[];
  const card = (r: Row): CardItem => {
    const frames = framesFor(r.format, r.body);
    const base = `/app/${practiceId}/content/${r.id}/download`;
    const v = encodeURIComponent(r.updated_at);
    const downloads =
      r.format === "leaflet"
        ? [{ label: "Print PDF", href: `${base}/leaflet.pdf` }]
        : r.format === "newsletter"
          ? [{ label: "Email HTML", href: `${base}/newsletter.html` }]
          : frames.slice(0, 10).map((_, i) => ({ label: frames.length > 1 ? `PNG ${i + 1}` : "PNG", href: `${base}/frame-${i}.png` }));
    if (r.short_link_id) downloads.push({ label: "QR code", href: `${base}/qr.png` });
    if (r.format === "reel" || r.format === "tv_video") downloads.push({ label: "Render video", href: `/app/${practiceId}/content/${r.id}` });
    return {
      id: r.id,
      format: r.format,
      formatLabel: FORMATS[r.format].label.replace(/ \(.*\)$/, ""),
      topic: r.topic,
      status: r.status,
      passed: r.compliance_passed,
      blocker: r.compliance?.findings?.find((f) => f.severity === "block")?.message ?? null,
      plannedFor: r.planned_for,
      scheduledFor: scheduled.get(r.id) ?? null,
      preview: `${base}/frame-0.svg?inline=1&v=${v}`,
      aspect: ASPECT[r.format],
      downloads,
      detailsHref: `/app/${practiceId}/content/${r.id}`,
      aestheticLabel: r.aesthetic ? AESTHETICS[r.aesthetic].label : null,
    };
  };

  const groups = (commands ?? [])
    .map((c) => ({ c, items: rows.filter((r) => r.command_id === c.id) }))
    .filter((g) => g.items.length || g.c.status !== "done");
  const loose = rows.filter((r) => !r.command_id || !(commands ?? []).some((c) => c.id === r.command_id));
  const firstName = ((profile?.full_name as string | null | undefined) ?? "").split(/\s+/).find((w: string) => w && !/^dr\.?$/i.test(w)) ?? null;
  const anyLive = PROVIDERS.some((p) => source(p.key).live);

  return (
    <main className="mx-auto max-w-7xl px-6 pb-24">
      <div className="flex justify-end">
        <SettingsDrawer
          s={{
            practiceId,
            isOwner,
            isClinical,
            showBilling: flags.show_billing,
            autopilotWeekly: Boolean(extra?.autopilot_weekly),
            autopilotMode: (extra?.autopilot_mode as "one_tap" | "full") ?? "one_tap",
            watch: watch ? { folder: watch.folder_name, provider: watch.provider, lastSynced: watch.last_synced_at, error: watch.last_error, auto: watch.auto_detected } : null,
            connections: PROVIDERS.map((p) => ({ provider: p.key, label: p.label, live: source(p.key).live, connected: connected.has(p.key) })),
            sandboxPhotos: !anyLive,
          }}
        />
      </div>

      <div className="pt-6">
        <CommandBar practiceId={practiceId} chips={CHIPS} canAttach={isClinical} firstName={firstName} />
      </div>

      {(clinicianCount ?? 0) === 0 || !practice.nhs_status ? (
        <div className="mx-auto mt-8 max-w-3xl rounded-2xl bg-white/80 px-5 py-3 text-sm text-stone-700 shadow-sm ring-1 ring-sky-100">
          <strong>One-time setup:</strong> {(clinicianCount ?? 0) === 0 ? "add your clinicians' GDC numbers" : "add your NHS/private status"} so every design carries the right disclosure.{" "}
          <Link className="font-semibold text-sky-700 underline" href={(clinicianCount ?? 0) === 0 ? `/app/${practiceId}/clinicians` : `/app/${practiceId}/onboarding`}>
            Do it now →
          </Link>
        </div>
      ) : null}

      {isClinical && (toCheck ?? []).length > 0 && <PhotoCheck practiceId={practiceId} assetIds={(toCheck ?? []).map((a) => a.id)} />}

      <div className="mt-14 space-y-14">
        {groups.map(({ c, items: its }) => (
          <section key={c.id}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="max-w-3xl text-lg font-semibold text-stone-900">
                {c.origin === "autopilot_weekly" ? "🤖 Autopilot · " : ""}
                <span className="text-stone-500">“</span>
                {c.prompt}
                <span className="text-stone-500">”</span>
              </h2>
              <span className="text-xs text-stone-500">{new Date(c.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</span>
            </div>
            {c.status === "failed" ? (
              <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800">This one didn&apos;t finish: {c.error}</p>
            ) : (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {its.map((r) => (
                  <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={isClinical} />
                ))}
              </div>
            )}
          </section>
        ))}
        {loose.length > 0 && (
          <section>
            <h2 className="mb-4 text-lg font-semibold text-stone-900">More designs</h2>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {loose.slice(0, 12).map((r) => (
                <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={isClinical} />
              ))}
            </div>
          </section>
        )}
        {rows.length === 0 && (commands ?? []).length === 0 && (
          <p className="text-center text-stone-500">Your designs will appear here. Try one of the ideas above to see it in seconds.</p>
        )}
      </div>
    </main>
  );
}
