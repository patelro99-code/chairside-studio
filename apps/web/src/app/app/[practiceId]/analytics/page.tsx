import Link from "next/link";
import { requirePractice } from "@/lib/practice";
import { ayrshareConfigured, refreshMetrics } from "@/lib/social";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analytics · Arc" };

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-slate/80">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-slate/80">{note}</p>}
    </div>
  );
}

export default async function AnalyticsPage({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ days?: string }> }) {
  const { practiceId } = await params;
  const days = [7, 30, 90].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  await requirePractice(practiceId);
  const since = new Date(Date.now() - days * 86400_000);
  const supabase = await createClient();
  if (ayrshareConfigured()) await refreshMetrics(practiceId).catch(() => 0);

  const [{ data: events }, { data: links }, { data: posts }, { data: metrics }] = await Promise.all([
    supabase.from("link_events").select("link_id, occurred_at, channel, device, referrer_host, visitor_hash").eq("practice_id", practiceId).gte("occurred_at", since.toISOString()).limit(20000),
    supabase.from("short_links").select("id, slug, label, destination").eq("practice_id", practiceId),
    supabase.from("scheduled_posts").select("id, status, provider, published_at, platforms").eq("practice_id", practiceId).gte("scheduled_for", since.toISOString()),
    supabase.from("post_metrics").select("scheduled_post_id, platform, captured_at, impressions, reach, likes, comments, shares, saves, clicks, video_views").eq("practice_id", practiceId).gte("captured_at", since.toISOString()),
  ]);

  const ev = (events ?? []).filter((e) => e.device !== "bot");
  const qr = ev.filter((e) => e.channel === "qr").length;
  const clicks = ev.length - qr;
  const uniques = new Set(ev.map((e) => e.visitor_hash).filter(Boolean)).size;

  // Daily series
  const byDay = new Map<string, { qr: number; link: number }>();
  for (let i = days - 1; i >= 0; i--) byDay.set(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10), { qr: 0, link: 0 });
  for (const e of ev) {
    const d = byDay.get(e.occurred_at.slice(0, 10));
    if (d) d[e.channel as "qr" | "link"]++;
  }
  const series = [...byDay.entries()];
  const max = Math.max(1, ...series.map(([, v]) => v.qr + v.link));

  const perLink = new Map<string, { qr: number; link: number }>();
  for (const e of ev) {
    const v = perLink.get(e.link_id) ?? { qr: 0, link: 0 };
    v[e.channel as "qr" | "link"]++;
    perLink.set(e.link_id, v);
  }
  const topLinks = (links ?? [])
    .map((l) => ({ ...l, ...(perLink.get(l.id) ?? { qr: 0, link: 0 }) }))
    .sort((a, b) => b.qr + b.link - (a.qr + a.link))
    .slice(0, 10);
  const devices = ["mobile", "desktop", "tablet", "unknown"].map((d) => [d, ev.filter((e) => e.device === d).length] as const);
  const refs = new Map<string, number>();
  for (const e of ev) if (e.referrer_host) refs.set(e.referrer_host, (refs.get(e.referrer_host) ?? 0) + 1);

  // Latest metrics snapshot per post+platform
  const latest = new Map<string, NonNullable<typeof metrics>[number]>();
  for (const m of metrics ?? []) {
    const k = `${m.scheduled_post_id}:${m.platform}`;
    if (!latest.has(k) || latest.get(k)!.captured_at < m.captured_at) latest.set(k, m);
  }
  const sum = (k: "impressions" | "reach" | "likes" | "comments" | "shares" | "saves" | "clicks" | "video_views") => [...latest.values()].reduce((a, m) => a + (m[k] ?? 0), 0);
  const published = (posts ?? []).filter((p) => p.status === "published");
  const simulated = published.filter((p) => p.provider === "sandbox").length;
  const W = 700;
  const H = 140;
  const bw = W / series.length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Analytics</h1>
          <p className="mt-1 text-sm text-slate">QR scans and link clicks are counted without cookies or IP addresses; bots are excluded.</p>
        </div>
        <nav className="flex gap-3 text-sm">
          {[7, 30, 90].map((d) => (
            <Link key={d} href={`/app/${practiceId}/analytics?days=${d}`} className={d === days ? "font-semibold text-brand" : "text-slate"}>
              {d} days
            </Link>
          ))}
        </nav>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="QR scans" value={qr} />
        <Stat label="Link clicks" value={clicks} />
        <Stat label="Unique visitors" value={uniques} note="Daily-rotating, approximate" />
        <Stat label="Posts published" value={published.length} note={simulated ? `${simulated} simulated (sandbox)` : undefined} />
      </div>

      <section className="rounded-lg border border-stone-200 bg-white p-4">
        <h2 className="text-sm font-semibold">Scans and clicks per day</h2>
        <svg viewBox={`0 0 ${W} ${H + 20}`} className="mt-3 w-full" role="img" aria-label={`Daily scans and clicks over ${days} days`}>
          {series.map(([day, v], i) => {
            const hq = (v.qr / max) * H;
            const hl = (v.link / max) * H;
            return (
              <g key={day}>
                <title>{`${day}: ${v.qr} scans, ${v.link} clicks`}</title>
                <rect x={i * bw + 1} y={H - hq} width={Math.max(1, bw - 2)} height={hq} className="fill-brand" />
                <rect x={i * bw + 1} y={H - hq - hl} width={Math.max(1, bw - 2)} height={hl} className="fill-stone-400" />
              </g>
            );
          })}
          <text x={0} y={H + 15} className="fill-stone-500 text-[10px]">{series[0]?.[0]}</text>
          <text x={W} y={H + 15} textAnchor="end" className="fill-stone-500 text-[10px]">{series.at(-1)?.[0]}</text>
        </svg>
        <p className="mt-2 flex gap-4 text-xs text-slate">
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 bg-brand" /> QR scans</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 bg-stone-400" /> Link clicks</span>
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
          <h2 className="font-semibold">Top links</h2>
          {topLinks.length === 0 ? (
            <p className="mt-2 text-slate/80">No short links yet. Add one to any content item.</p>
          ) : (
            <table className="mt-2 w-full">
              <thead className="text-left text-xs text-slate/80">
                <tr><th className="py-1">Link</th><th className="text-right">Scans</th><th className="text-right">Clicks</th></tr>
              </thead>
              <tbody>
                {topLinks.map((l) => (
                  <tr key={l.id} className="border-t border-stone-100">
                    <td className="max-w-[240px] truncate py-1.5" title={l.destination}>{l.label ?? l.slug}</td>
                    <td className="text-right tabular-nums">{l.qr}</td>
                    <td className="text-right tabular-nums">{l.link}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
          <h2 className="font-semibold">Devices and sources</h2>
          <ul className="mt-2 space-y-1">
            {devices.map(([d, n]) => (
              <li key={d} className="flex justify-between"><span className="capitalize">{d}</span><span className="tabular-nums">{n}</span></li>
            ))}
          </ul>
          <p className="mt-3 text-xs font-medium text-slate/80">Referrers</p>
          <ul className="mt-1 space-y-1">
            {[...refs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([h, n]) => (
              <li key={h} className="flex justify-between"><span>{h}</span><span className="tabular-nums">{n}</span></li>
            ))}
            {refs.size === 0 && <li className="text-slate/80">Mostly direct (QR scans and apps don&apos;t send referrers).</li>}
          </ul>
        </section>
      </div>

      <section className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
        <h2 className="font-semibold">Social engagement</h2>
        {ayrshareConfigured() ? (
          latest.size === 0 ? (
            <p className="mt-2 text-slate/80">Engagement appears here a few hours after posts go live.</p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Impressions" value={sum("impressions")} />
              <Stat label="Reach" value={sum("reach")} />
              <Stat label="Likes + comments" value={sum("likes") + sum("comments")} />
              <Stat label="Shares + saves" value={sum("shares") + sum("saves")} />
            </div>
          )
        ) : (
          <p className="mt-2 text-slate/80">Engagement numbers appear once social publishing is connected. We don&apos;t estimate them.</p>
        )}
      </section>
    </div>
  );
}
