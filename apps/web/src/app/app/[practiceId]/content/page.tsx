import Link from "next/link";
import { FORMATS, type ContentFormat } from "@chairside/content";
import { peopleIn } from "@/lib/people";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { flagOf, statusLabel } from "@/lib/waiting";
import { restoreContent } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Content · Arc" };

const TONE = { red: "bg-red-100 text-red-900", amber: "bg-amber-100 text-amber-900", green: "bg-blue-100 text-blue-900" } as const;

export default async function ContentList({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ archived?: string; show?: string }> }) {
  const { practiceId } = await params;
  const { archived, show } = await searchParams;
  const old = show === "archived";
  const justArchived = archived && /^[0-9a-f-]{36}$/.test(archived) ? archived : null;
  await requirePractice(practiceId);
  const supabase = await createClient();
  const list = supabase
    .from("content_items")
    .select("id, format, topic, status, compliance_passed, rating:compliance->>rating, approved_by, approved_via, created_at")
    .eq("practice_id", practiceId);
  const { data } = await (old ? list.eq("status", "archived") : list.neq("status", "archived"))
    .order("created_at", { ascending: false })
    .limit(100);
  const people = await peopleIn(practiceId, (data ?? []).map((c) => c.approved_by as string | null));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{old ? "Archived content" : "Content"}</h1>
        <Link href={`/app/${practiceId}/create`} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">
          Create content
        </Link>
      </div>
      {justArchived && (
        <form action={restoreContent.bind(null, practiceId, justArchived)} role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm">
          <span>Archived.</span>
          <button className="min-h-11 px-2 font-medium underline">Undo</button>
        </form>
      )}
      {(data ?? []).length === 0 && old ? (
        <p className="text-sm text-slate">Nothing is archived.</p>
      ) : (data ?? []).length === 0 ? (
        <p className="text-sm text-slate/80">Nothing yet. Create your first post, leaflet or video from your seminar material.</p>
      ) : (
        <table className="w-full rounded-lg border border-stone-200 bg-white text-sm">
          <thead>
            <tr className="text-left text-xs text-slate">
              <th scope="col" className="px-4 py-3 font-medium">Title</th>
              <th scope="col" className="px-4 py-3 font-medium">Format</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
              <th scope="col" className="px-4 py-3 font-medium">Approved by</th>
              <th scope="col" className="px-4 py-3 font-medium">Made on</th>
            </tr>
          </thead>
          <tbody>
            {data!.map((c) => (
              <tr key={c.id} className="border-t border-stone-100">
                <td className="px-4 py-3">
                  <Link href={`/app/${practiceId}/content/${c.id}`} className="text-brand hover:underline">
                    {c.topic}
                  </Link>
                </td>
                <td className="px-4 py-3 text-slate">{FORMATS[c.format as ContentFormat]?.label}</td>
                <td className="px-4 py-3">
                  <span className={`rounded px-2 py-0.5 text-xs ${c.status === "approved" ? "bg-green-100 text-green-900" : c.status === "archived" ? "bg-stone-100 text-stone-900" : TONE[flagOf({ compliance_passed: c.compliance_passed, compliance: { rating: c.rating as string | null } })]}`}>
                    {statusLabel({ status: c.status, compliance_passed: c.compliance_passed, compliance: { rating: c.rating as string | null } })}
                  </span>
                </td>
                <td className="px-4 py-3 text-slate">{c.status !== "approved" ? "" : c.approved_by ? (people.get(c.approved_by as string)?.name ?? "") : c.approved_via === "autopilot" ? "Autopilot" : ""}
                </td>
                <td className="px-4 py-3 text-slate/80">{new Date(c.created_at).toLocaleDateString("en-GB")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Link href={`/app/${practiceId}/content${old ? "" : "?show=archived"}`} className="inline-flex min-h-11 items-center text-sm text-slate underline">
        {old ? "Back to current content" : "See archived content"}
      </Link>
    </div>
  );
}
