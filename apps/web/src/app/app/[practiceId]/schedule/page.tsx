import Link from "next/link";
import { buildCalendar, parseAnchor, PLATFORMS, type Platform } from "@chairside/content";
import { ScheduleCalendar } from "@/components/schedule-calendar";
import { requirePractice } from "@/lib/practice";
import { ayrshareConfigured, processDuePosts } from "@/lib/social";
import { createClient } from "@/lib/supabase/server";
import { cancelScheduled, linkAccounts, refreshAccounts } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Schedule · Arc" };

const fmt = (d: string) => new Date(d).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

export default async function SchedulePage({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ link?: string; cal?: string; d?: string }> }) {
  const { practiceId } = await params;
  const { link, cal, d } = await searchParams;
  const { role } = await requirePractice(practiceId);
  const canPost = role === "owner" || role === "marketing" || role === "super_admin";
  await processDuePosts(practiceId).catch(() => 0);
  const supabase = await createClient();
  const [{ data: posts }, { data: social }] = await Promise.all([
    supabase
      .from("scheduled_posts")
      .select("id, platforms, caption, scheduled_for, status, provider, error, post_urls, content_items(topic)")
      .eq("practice_id", practiceId)
      .order("scheduled_for", { ascending: false })
      .limit(100),
    supabase.from("practice_social").select("provider, platforms, linked_at").eq("practice_id", practiceId).maybeSingle(),
  ]);
  const live = ayrshareConfigured();
  const calendar = buildCalendar(
    cal === "week" ? "week" : "month",
    parseAnchor(d),
    (posts ?? [])
      .filter((p) => p.status !== "cancelled")
      .map((p) => {
        const ci = (Array.isArray(p.content_items) ? p.content_items[0] : p.content_items) as { topic?: string } | null;
        return { id: p.id as string, at: p.scheduled_for as string, title: ci?.topic ? ci.topic.replace(/_/g, " ") : ((p.caption as string | null) ?? "Post").slice(0, 40), format: "", status: p.status as string };
      }),
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Schedule</h1>
        <p className="mt-1 text-sm text-slate">Approved posts, carousels and stories go out at the time you choose (UK time).</p>
      </div>

      <ScheduleCalendar cal={calendar} basePath={`/app/${practiceId}/schedule`} />

      <section className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
        <h2 className="font-semibold">Social accounts</h2>
        {live ? (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span>{social?.platforms?.length ? `Connected: ${social.platforms.map((p: string) => PLATFORMS[p as Platform]?.label ?? p).join(", ")}` : "No accounts connected yet."}</span>
            {canPost && (
              <>
                <form action={linkAccounts.bind(null, practiceId)}>
                  <button className="rounded-md bg-brand px-3 py-1.5 text-white">Connect accounts</button>
                </form>
                <form action={refreshAccounts.bind(null, practiceId)}>
                  <button className="text-slate underline">Refresh</button>
                </form>
              </>
            )}
          </div>
        ) : (
          <p className="mt-2 text-amber-800">Sandbox: posts are queued and marked as published (simulated) at their time. Nothing is posted to real accounts.</p>
        )}
        {link === "unavailable" && <p className="mt-2 text-red-700">Account linking isn&apos;t configured yet.</p>}
      </section>

      <section>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Posts</h2>
          <Link href={`/app/${practiceId}/content`} className="text-sm text-brand underline">
            Schedule from approved content →
          </Link>
        </div>
        {(posts ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-slate/80">Nothing scheduled yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
            {posts!.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{(p.content_items as unknown as { topic: string } | null)?.topic ?? "Post"}</p>
                  <p className="truncate text-xs text-slate/80">{p.caption}</p>
                </div>
                <span className="text-xs text-slate">{(p.platforms as Platform[]).map((x) => PLATFORMS[x]?.label).join(", ")}</span>
                <span className="text-xs">{fmt(p.scheduled_for)}</span>
                <span
                  className={`rounded px-2 py-0.5 text-xs ${
                    p.status === "published" ? "bg-green-100 text-green-900" : p.status === "failed" ? "bg-red-100 text-red-900" : p.status === "cancelled" ? "bg-stone-100 text-slate/80" : "bg-blue-100 text-blue-900"
                  }`}
                  title={p.error ?? undefined}
                >
                  {p.status}
                  {p.provider === "sandbox" && p.status === "published" ? " (simulated)" : ""}
                </span>
                {Object.entries((p.post_urls ?? {}) as Record<string, string>).map(([k, u]) => (
                  <a key={k} href={u} target="_blank" rel="noreferrer" className="text-xs text-brand underline">
                    {k}
                  </a>
                ))}
                {canPost && p.status === "queued" && (
                  <form action={cancelScheduled.bind(null, practiceId, p.id)}>
                    <button className="text-xs text-red-700 underline">Cancel</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
