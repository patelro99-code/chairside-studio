import Link from "next/link";
import { decisionHistory } from "@/lib/notices";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { PolicyForm, WithdrawButton } from "./policy";

export const dynamic = "force-dynamic";
export const metadata = { title: "Legal notices · Arc" };

const KIND = { signed: "Signed", switched: "Switched to compliant wording", withdrawn: "Signature withdrawn" } as const;

/** Every decision about a notice, newest first. Nothing here can be edited or deleted. */
export default async function NoticesPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const [{ data: policy }, rows] = await Promise.all([supabase.from("practice_notice_policy").select("block_red, block_amber").eq("practice_id", practiceId).maybeSingle(), decisionHistory(practiceId)]);
  const gone = new Set(rows.filter((r) => r.kind === "withdrawn").map((r) => r.supersedes));
  return (
    <main className="mx-auto max-w-3xl px-5 pb-24 pt-8 sm:px-8">
      <h1 className="font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">Legal notices</h1>
      <p className="mt-3 max-w-2xl text-lg text-slate">Decisions about legal notices: who decided what, and when. Records are kept even if a decision is later withdrawn. To see who approved a design, open{" "}
        <Link href={`/app/${practiceId}/content`} className="underline underline-offset-4">
          your content list
        </Link>
        .</p>

      <h2 className="mt-12 font-display text-2xl font-light">Your practice&apos;s rules</h2>
      <p className="mt-2 text-sm text-slate">You can be stricter than Arc, never looser.</p>
      <PolicyForm practiceId={practiceId} initial={{ red: policy?.block_red ?? false, amber: policy?.block_amber ?? false }} canEdit={role === "owner"} />

      <h2 className="mt-12 font-display text-2xl font-light">History</h2>
      {rows.length === 0 && <p className="mt-3 text-slate">No decisions about legal notices yet.</p>}
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {rows.map((r) => {
          const body = (r.draft.body ?? r.draft.content) as { title?: string; headline?: string; caption?: string; intro?: string } | undefined;
          return (
            <li key={r.id} className="py-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">
                  {KIND[r.kind]} <span className="font-normal text-slate">({r.rating}, {r.region.toUpperCase()})</span>
                </p>
                <p className="text-xs text-slate">{new Date(r.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</p>
              </div>
              <p className="mt-1">{body?.title ?? body?.headline ?? String(r.draft.topic ?? r.draft.treatment ?? "")}</p>
              {r.signer_name && <p className="text-slate">By {r.signer_name}</p>}
              {r.reason && <p className="text-slate">Reason: {r.reason}</p>}
              <details className="mt-2 text-slate">
                <summary className="cursor-pointer text-xs">Exact draft, notice and wording</summary>
                <div className="mt-2 space-y-2 rounded-xl bg-enamel p-4 text-xs">
                  <p className="whitespace-pre-line">{body?.caption ?? body?.intro}</p>
                  <ul className="list-disc pl-4">
                    {(r.notices.findings ?? []).map((f, i) => (
                      <li key={i}>
                        {f.message} {f.source && <a className="underline" href={f.source.url} target="_blank" rel="noreferrer">{f.source.label}</a>}
                      </li>
                    ))}
                  </ul>
                  {r.declaration_text && (
                    <p>
                      Declaration version {r.declaration_id}: &ldquo;{r.declaration_text}&rdquo;
                    </p>
                  )}
                  <p className="break-all">Draft code: {r.fingerprint}</p>
                </div>
              </details>
              <div className="mt-2 flex gap-4">
                {r.item_id && <Link href={`/app/${practiceId}/content/${r.item_id}`} className="text-xs underline underline-offset-2">Open the design</Link>}
                {r.page_id && <Link href={`/studio/${practiceId}/enquiries/pages/${r.page_id}`} className="text-xs underline underline-offset-2">Open the page</Link>}
                {r.kind === "signed" && !gone.has(r.id) && role === "owner" && <WithdrawButton practiceId={practiceId} id={r.id} />}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
