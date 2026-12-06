import Link from "next/link";
import { PROVIDERS, source } from "@/lib/media/connections";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { disconnectProvider } from "./actions";
import { Uploader } from "./uploader";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  needs_review: { label: "Needs anonymisation check", cls: "bg-amber-100 text-amber-900" },
  confirmed: { label: "Anonymised", cls: "bg-green-100 text-green-900" },
  identifiable: { label: "Vault · identifiable", cls: "bg-purple-100 text-purple-900" },
};

export default async function MediaPage({
  params,
  searchParams,
}: {
  params: Promise<{ practiceId: string }>;
  searchParams: Promise<{ connect_error?: string; filter?: string }>;
}) {
  const { practiceId } = await params;
  const { connect_error, filter } = await searchParams;
  const { role, userId } = await requirePractice(practiceId);
  const clinical = role === "owner" || role === "clinician" || role === "super_admin";
  const supabase = await createClient();

  let q = supabase
    .from("media_assets")
    .select("id, title, kind, status, anonymisation_status, bucket, created_at, metadata_removed")
    .eq("practice_id", practiceId)
    .order("created_at", { ascending: false })
    .limit(120);
  if (filter === "review") q = q.eq("anonymisation_status", "needs_review");
  if (filter === "ready") q = q.eq("anonymisation_status", "confirmed");
  if (filter === "vault") q = q.eq("bucket", "clinical-vault");
  if (!clinical) q = q.eq("anonymisation_status", "confirmed");

  const [{ data: assets }, { data: connections }, { data: vault }, { data: patients }] = await Promise.all([
    q,
    supabase.from("media_connections").select("provider, live, account_label").eq("practice_id", practiceId).eq("user_id", userId),
    supabase.from("practice_vault").select("enabled, mk_source").eq("practice_id", practiceId).maybeSingle(),
    clinical
      ? supabase.from("vault_patients").select("id, label").eq("practice_id", practiceId).is("shredded_at", null).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as { id: string; label: string }[] }),
  ]);
  const connected = new Map((connections ?? []).map((c) => [c.provider, c]));

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Clinical photos</h1>
          <p className="mt-1 text-sm text-stone-600">
            Location, camera and date metadata is removed on arrival. Crop and cover anything identifying, then confirm before a photo can
            be used in content.
          </p>
        </div>
        {clinical && (
          <Link href={`/app/${practiceId}/vault`} className="text-sm text-brand underline">
            Clinical Vault {vault?.enabled ? "· on" : "· off"}
          </Link>
        )}
      </div>

      {connect_error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">Couldn&apos;t connect {connect_error.replace("_", " ")}. Please try again.</p>}

      {clinical && (
        <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <Uploader practiceId={practiceId} vaultEnabled={Boolean(vault?.enabled)} patients={patients ?? []} />
          <div className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
            <h2 className="text-sm font-semibold">Import from the cloud</h2>
            {PROVIDERS.map((p) => {
              const c = connected.get(p.key);
              const live = source(p.key).live;
              return (
                <div key={p.key} className="flex items-center justify-between text-sm">
                  <span>
                    {p.label}
                    {!live && <span className="ml-1 rounded bg-stone-100 px-1.5 text-[10px] uppercase text-stone-500">sandbox</span>}
                  </span>
                  {c ? (
                    <span className="flex gap-3">
                      <Link href={`/app/${practiceId}/media/import/${p.key}`} className="text-brand underline">
                        Browse
                      </Link>
                      <form action={disconnectProvider.bind(null, practiceId, p.key)}>
                        <button className="text-stone-500 underline">Disconnect</button>
                      </form>
                    </span>
                  ) : (
                    <a href={`/api/connectors/${p.key}/start?practice=${practiceId}`} className="text-brand underline">
                      Connect
                    </a>
                  )}
                </div>
              );
            })}
            <details className="text-xs text-stone-600">
              <summary className="cursor-pointer">iCloud Photos or Adobe Lightroom?</summary>
              <p className="mt-2">
                Neither offers a practice-safe API for photo libraries. Export the selected photos (iCloud: Photos → Share → Save to Files;
                Lightroom: Export to a Dropbox/OneDrive folder) and upload them here or import from that cloud folder. Metadata is stripped
                either way.
              </p>
            </details>
          </div>
        </section>
      )}

      <nav className="flex gap-4 text-sm">
        {[
          ["", "All"],
          ["review", "Needs check"],
          ["ready", "Ready to use"],
          ...(clinical && vault?.enabled ? [["vault", "Vault"]] : []),
        ].map(([k, label]) => (
          <Link key={k} href={`/app/${practiceId}/media${k ? `?filter=${k}` : ""}`} className={(filter ?? "") === k ? "font-semibold text-brand" : "text-stone-600"}>
            {label}
          </Link>
        ))}
      </nav>

      {(assets ?? []).length === 0 ? (
        <p className="text-sm text-stone-500">No photos yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {assets!.map((a) => (
            <li key={a.id}>
              <Link href={`/app/${practiceId}/media/${a.id}`} className="block overflow-hidden rounded-lg border border-stone-200 bg-white hover:border-brand">
                {a.status === "ready" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/app/${practiceId}/media/file/${a.id}/thumb`} alt={a.title ?? "Clinical photo"} className="aspect-square w-full bg-stone-100 object-cover" loading="lazy" />
                ) : (
                  <div className="flex aspect-square items-center justify-center bg-stone-100 text-xs text-stone-500">{a.status}</div>
                )}
                <div className="space-y-1 p-2">
                  <p className="truncate text-xs font-medium">{a.title ?? a.kind}</p>
                  <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] ${STATUS[a.anonymisation_status]?.cls}`}>
                    {STATUS[a.anonymisation_status]?.label}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
