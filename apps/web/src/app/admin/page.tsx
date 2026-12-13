import Link from "next/link";
import { listTakedowns, openCounts, type EditStatus } from "@/lib/edit-requests";
import { automationStatuses, loadHeartbeats } from "@/lib/ops";
import { requireSuperAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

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
  pilot_active: "Pilot (free, no billing UI)",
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
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Practices</h1>
        <Link href="/admin/practices/new" className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">
          New practice
        </Link>
      </div>
      <p className="mt-1 text-sm text-stone-600">
        Pilot dates are visible only here. Practices see no pricing, billing or countdowns until you move them to
        Conversion required.
      </p>

      {error && <p className="mt-6 text-sm text-red-700">Could not load practices: {error.message}</p>}

      {takedowns.length > 0 && (
        <Link href="/admin/requests" className="mt-6 block rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {takedowns.length} post{takedowns.length === 1 ? "" : "s"} to take down or confirm cancelled after consent was withdrawn →
        </Link>
      )}

      {attention.length > 0 && (
        <Link href="/admin/integrations" className="mt-6 block rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700">
          {attention.filter((a) => a.state !== "waiting").length > 0 ? <strong className="text-red-700">Automation problem: </strong> : null}
          {attention.map((a) => a.label).join(", ")} {attention.length === 1 ? "needs" : "need"} attention →
        </Link>
      )}

      {(openReqs ?? []).length > 0 && (
        <Link href="/admin/requests" className="mt-6 block rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {(openReqs ?? []).length} edit request{(openReqs ?? []).length === 1 ? "" : "s"} waiting →
        </Link>
      )}

      <div className="mt-6 grid grid-cols-3 gap-4">
        <Stat label="Practices" value={rows.length} />
        <Stat label="In pilot" value={rows.filter((r) => r.state === "pilot_active").length} />
        <Stat label="Pilot ended (day 30+)" value={eligible} />
      </div>

      <table className="mt-8 w-full overflow-hidden rounded-lg border border-stone-200 bg-white text-sm">
        <thead className="bg-stone-100 text-left text-stone-600">
          <tr>
            <th className="px-4 py-2 font-medium">Practice</th>
            <th className="px-4 py-2 font-medium">Region</th>
            <th className="px-4 py-2 font-medium">State</th>
            <th className="px-4 py-2 font-medium">Day</th>
            <th className="px-4 py-2 font-medium">Eligible from</th>
            <th className="px-4 py-2 font-medium">Campaigns this week</th>
            <th className="px-4 py-2 font-medium">Edit requests</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-4 py-6 text-center text-stone-500">
                No practices yet. Create one with “New practice”.
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.practice_id} className="border-t border-stone-100">
              <td className="px-4 py-2">
                <Link href={`/admin/practices/${r.practice_id}`} className="text-brand hover:underline">
                  {r.practice_name}
                </Link>
              </td>
              <td className="px-4 py-2 uppercase">{r.region}</td>
              <td className="px-4 py-2">
                {STATE_LABEL[r.state] ?? r.state}
                {r.state === "pilot_active" && r.is_eligible && (
                  <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">ready for paywall</span>
                )}
              </td>
              <td className="px-4 py-2">{r.days_since_start}</td>
              <td className="px-4 py-2">{new Date(r.eligible_at).toLocaleDateString("en-GB")}</td>
              <td className="px-4 py-2">
                {(() => {
                  const q = quotas.get(r.practice_id);
                  if (!q) return "–";
                  const full = q.used >= q.cap;
                  return <span className={q.paused ? "text-stone-400" : full ? "text-rose-700" : ""}>{q.paused ? "Paused" : `${q.used} / ${q.cap}${full ? " · limit reached" : ""}`}</span>;
                })()}
              </td>
              <td className="px-4 py-2">
                {reqCounts.get(r.practice_id) ? (
                  <Link href="/admin/requests" className="text-amber-800 hover:underline">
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
        <h2 className="text-lg font-semibold">Pilot invitation requests</h2>
        {(requests ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No requests yet. They arrive from the public homepage form.</p>
        ) : (
          <table className="mt-3 w-full rounded-lg border border-stone-200 bg-white text-sm">
            <tbody>
              {requests!.map((r) => (
                <tr key={r.id} className="border-t border-stone-100 align-top">
                  <td className="px-4 py-2 font-medium">{r.name}</td>
                  <td className="px-4 py-2">{r.practice_name}</td>
                  <td className="px-4 py-2"><a className="text-brand underline" href={`mailto:${r.email}`}>{r.email}</a></td>
                  <td className="px-4 py-2 text-stone-600">{r.role}</td>
                  <td className="max-w-xs px-4 py-2 text-stone-600">{r.message}</td>
                  <td className="px-4 py-2 text-stone-500">{new Date(r.created_at).toLocaleDateString("en-GB")}</td>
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
    <div className="rounded-lg border border-stone-200 bg-white p-4">
      <div className="text-sm text-stone-600">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}
