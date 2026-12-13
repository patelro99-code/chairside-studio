import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { listEditRequests } from "@/lib/edit-requests";
import { RequestRow } from "./request-row";

export const dynamic = "force-dynamic";

export default async function EditRequestsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireSuperAdmin();
  const { view } = await searchParams;
  const resolved = view === "resolved";
  const rows = await listEditRequests(resolved ? "resolved" : "active");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Edit requests</h1>
          <p className="mt-1 text-sm text-stone-600">Notes practices send from their review feed. Your reply shows on their campaign card.</p>
        </div>
        <div className="flex gap-2 text-sm">
          <Link href="/admin/requests" className={`rounded-full px-3 py-1 ${resolved ? "text-stone-600" : "bg-stone-900 text-white"}`}>
            Open
          </Link>
          <Link href="/admin/requests?view=resolved" className={`rounded-full px-3 py-1 ${resolved ? "bg-stone-900 text-white" : "text-stone-600"}`}>
            Resolved
          </Link>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-stone-200 bg-white p-6 text-sm text-stone-600">{resolved ? "Nothing resolved yet." : "No open requests. 🎉"}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <RequestRow key={r.id} row={r} />
          ))}
        </ul>
      )}
    </div>
  );
}
