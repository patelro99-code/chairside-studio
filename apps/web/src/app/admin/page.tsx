import Link from "next/link";
import { listTakedowns, openCounts, type EditStatus } from "@/lib/edit-requests";
import { automationStatuses, loadHeartbeats } from "@/lib/ops";
import { requireSuperAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { Badge, type Tone } from "@/components/ui";

export const dynamic = "force-dynamic";

interface OverviewRow {
  practice_id: string;
  practice_name: string;
  region: string;
  state: string;
  pilot_started_at: string;
  eligible_at: string;
  is_eligible: boolean;
  days_since_start: number;
  conversion_triggered_at: string | null;
}

const STATE_LABEL: Record<string, string> = {
  pilot_active: "Pilot",
  conversion_required: "Conversion required",
  paid_active: "Paid",
  past_due: "Past due",
  cancelled: "Cancelled",
};

export default async function AdminHome() {
  await requireSuperAdmin();
  const admin = createAdminClient();

  const { data, error } = await admin
    .schema("billing")
    .from("founder_overview")
    .select("*")
    .order("pilot_started_at", { ascending: true });

  const rows = (data ?? []) as OverviewRow[];
  // Weekly campaign allowance per practice (cost control).
  const quotas = new Map(
    await Promise.all(
      rows.map(async (r) => [r.practice_id, (await admin.rpc("case_quota", { p_practice_id: r.practice_id })).data as { cap: number; used: number; paused: boolean } | null] as const),
    ),
  );
  const { data: requests } = await admin.from("pilot_requests").select("id, name, practice_name, email, role, message, status, created_at").order("created_at", { ascending: false }).limit(25);
  const { data: openReqs } = await admin.from("edit_requests").select("practice_id, status").in("status", ["open", "in_progress"]);
  const reqCounts = openCounts((openReqs ?? []).map((q) => ({ practiceId: q.practice_id as string, status: q.status as EditStatus })));
  const takedowns = await listTakedowns().catch(() => []);
  const attention = automationStatuses(process.env, await loadHeartbeats().catch(() => [])).filter((a) => ["failing", "overdue", "waiting"].includes(a.state));
  const eligible = rows.filter((r) => r.state === "pilot_active" && r.is_eligible).length;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Master Console</p>
          <h1 className="mt-3">Practices</h1>
        </div>
        <Link href="/admin/practices/new" className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-surface hover:bg-ink/90">
          New practice
        </Link>
      </div>
      <p className="mt-3 text-[13px] text-slate">
        Pilot dates are visible only here. Practices see no pricing, billing or countdowns until you move them to
        Conversion required.
      </p>

      {error && <p className="mt-6 text-sm text-bad">Could not load practices: {error.message}</p>}

      {takedowns.length > 0 && (
        <Alert href="/admin/requests" tone="bad" title="Takedown">
          {takedowns.length} post{takedowns.length === 1 ? "" : "s"} to take down or confirm cancelled after consent was withdrawn.
        </Alert>
      )}

      {attention.length > 0 && (
        <Alert href="/admin/integrations" tone={attention.some((a) => a.state !== "waiting") ? "bad" : "warn"} title={attention.some((a) => a.state !== "waiting") ? "Failing" : "Waiting on keys"}>
          {attention.map((a) => a.label).join(", ")} {attention.length === 1 ? "needs" : "need"} attention.
        </Alert>
      )}

      {(openReqs ?? []).length > 0 && (
        <Alert href="/admin/requests" tone="warn" title="Edit requests">
          {(openReqs ?? []).length} edit request{(openReqs ?? []).length === 1 ? "" : "s"} waiting.
        </Alert>
      )}

      <div className="mt-8 grid grid-cols-3 divide-x divide-line rounded-2xl border border-line bg-enamel">
        <Stat label="Practices" value={rows.length} />
        <Stat label="In pilot" value={rows.filter((r) => r.state === "pilot_active").length} />
        <Stat label="Pilot ended (day 30+)" value={eligible} />
      </div>

      <table className="mt-8 w-full overflow-hidden rounded-xl border border-line bg-enamel text-sm">
        <thead className="border-b border-line text-left">
          <tr>
            <th className="px-4 py-3">Practice</th>
            <th className="px-4 py-3">Region</th>
            <th className="px-4 py-3">State</th>
            <th className="px-4 py-3">Day</th>
            <th className="px-4 py-3">Eligible from</th>
            <th className="px-4 py-3">Campaigns this week</th>
            <th className="px-4 py-3">Edit requests</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-4 py-6 text-center text-slate/80">
                No practices yet. Create one with “New practice”.
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.practice_id} className="border-t border-line">
              <td className="px-4 py-3">
                <Link href={`/admin/practices/${r.practice_id}`} className="font-medium text-ink hover:text-gold-deep">
                  {r.practice_name}
                </Link>
              </td>
              <td className="px-4 py-3 uppercase">{r.region}</td>
              <td className="px-4 py-3">
                <Badge tone={STATE_TONE[r.state] ?? "neutral"}>{STATE_LABEL[r.state] ?? r.state}</Badge>
                {r.state === "pilot_active" && r.is_eligible && (
                  <span className="ml-2">
                    <Badge tone="warn">Ready for paywall</Badge>
                  </span>
                )}
              </td>
              <td className="px-4 py-3">{r.days_since_start}</td>
              <td className="px-4 py-3">{new Date(r.eligible_at).toLocaleDateString("en-GB")}</td>
              <td className="px-4 py-3">
                {(() => {
                  const q = quotas.get(r.practice_id);
                  if (!q) return "–";
                  const full = q.used >= q.cap;
                  if (q.paused) return <span className="text-slate/70">Paused</span>;
                  return (
                    <span className="flex items-center gap-2.5">
                      <span className="h-1 w-20 overflow-hidden rounded-full bg-line">
                        <span className={`block h-full ${full ? "bg-bad" : "bg-ink"}`} style={{ width: `${Math.min(100, (q.used / Math.max(1, q.cap)) * 100)}%` }} />
                      </span>
                      <span className={`tabular-nums ${full ? "text-bad" : "text-slate"}`}>
                        {q.used}/{q.cap}
                      </span>
                    </span>
                  );
                })()}
              </td>
              <td className="px-4 py-3">
                {reqCounts.get(r.practice_id) ? (
                  <Link href="/admin/requests" className="text-warn hover:underline">
                    {reqCounts.get(r.practice_id)} open
                  </Link>
                ) : (
                  "–"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="mt-10">
        <h2>Pilot invitation requests</h2>
        {(requests ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-slate/80">No requests yet. They arrive from the public homepage form.</p>
        ) : (
          <table className="mt-4 w-full rounded-xl border border-line bg-enamel text-sm">
            <tbody>
              {requests!.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="px-4 py-3 font-medium">{r.name}</td>
                  <td className="px-4 py-3">{r.practice_name}</td>
                  <td className="px-4 py-3"><a className="text-gold-deep underline-offset-4 hover:underline" href={`mailto:${r.email}`}>{r.email}</a></td>
                  <td className="px-4 py-3 text-slate">{r.role}</td>
                  <td className="max-w-xs px-4 py-2 text-slate">{r.message}</td>
                  <td className="px-4 py-3 text-slate/80">{new Date(r.created_at).toLocaleDateString("en-GB")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-6 py-5">
      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate">{label}</div>
      <div className="mt-2 font-display text-[2.4rem] font-light leading-none tabular-nums">{value}</div>
    </div>
  );
}

const STATE_TONE: Record<string, Tone> = { pilot_active: "neutral", conversion_required: "warn", paid_active: "good", past_due: "bad", cancelled: "neutral" };

function Alert({ href, tone, title, children }: { href: string; tone: "bad" | "warn"; title: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={`mt-4 flex items-center gap-4 rounded-xl border-l-2 bg-enamel px-5 py-3.5 text-sm ring-1 ring-line hover:ring-ink/25 ${tone === "bad" ? "border-l-bad" : "border-l-warn"}`}>
      <Badge tone={tone}>{title}</Badge>
      <span className="text-ink/85">{children}</span>
    </Link>
  );
}
