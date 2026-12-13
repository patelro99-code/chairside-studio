import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { listEditRequests, listTakedowns } from "@/lib/edit-requests";
import { RequestRow } from "./request-row";

export const dynamic = "force-dynamic";

export default async function EditRequestsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireSuperAdmin();
  const { view } = await searchParams;
  const resolved = view === "resolved";
  const [rows, takedowns] = await Promise.all([listEditRequests(resolved ? "resolved" : "active"), resolved ? Promise.resolve([]) : listTakedowns()]);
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
      {takedowns.length > 0 && (
        <section className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <h2 className="font-semibold">Take these down: patient consent was withdrawn or expired</h2>
          <p className="mt-1 text-red-800">Chairside cancelled everything still queued. These were already live and need removing by hand, then telling the practice.</p>
          <ul className="mt-3 space-y-1">
            {takedowns.map((t) => (
              <li key={t.postId}>
                <span className="font-medium">{t.practiceName}</span> · {t.platforms.join(", ")} · {t.reason}
                {t.flaggedInFlight ? " · published while consent was being withdrawn" : ""}
                {Object.entries(t.urls).map(([k, u]) => (
                  <a key={k} href={u} target="_blank" rel="noreferrer noopener" className="ml-2 underline">
                    {k}
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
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
