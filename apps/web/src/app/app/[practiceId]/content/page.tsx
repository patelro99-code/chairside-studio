import Link from "next/link";
import { FORMATS, type ContentFormat } from "@chairside/content";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ContentList({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase
    .from("content_items")
    .select("id, format, topic, status, compliance_passed, engine, created_at")
    .eq("practice_id", practiceId)
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Content</h1>
        <Link href={`/app/${practiceId}/create`} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">
          Create content
        </Link>
      </div>
      {(data ?? []).length === 0 ? (
        <p className="text-sm text-stone-500">Nothing yet. Create your first post, leaflet or video from your seminar material.</p>
      ) : (
        <table className="w-full rounded-lg border border-stone-200 bg-white text-sm">
          <tbody>
            {data!.map((c) => (
              <tr key={c.id} className="border-t border-stone-100">
                <td className="px-4 py-3">
                  <Link href={`/app/${practiceId}/content/${c.id}`} className="text-brand hover:underline">
                    {c.topic}
                  </Link>
                </td>
                <td className="px-4 py-3 text-stone-600">{FORMATS[c.format as ContentFormat]?.label}</td>
                <td className="px-4 py-3">
                  {c.status === "approved" ? (
                    <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-900">Approved</span>
                  ) : c.compliance_passed ? (
                    <span className="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-900">Ready for approval</span>
                  ) : (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Needs changes</span>
                  )}
                </td>
                <td className="px-4 py-3 text-stone-500">{new Date(c.created_at).toLocaleDateString("en-GB")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
