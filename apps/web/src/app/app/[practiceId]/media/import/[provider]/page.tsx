import Link from "next/link";
import { notFound } from "next/navigation";
import { accessToken, isProvider, PROVIDERS, source } from "@/lib/media/connections";
import { requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { ImportPicker } from "./picker";

export const dynamic = "force-dynamic";
export const metadata = { title: "Import photos · Arc" };

export default async function ImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ practiceId: string; provider: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { practiceId, provider } = await params;
  const { cursor } = await searchParams;
  if (!isProvider(provider)) notFound();
  const { userId } = await requirePracticeRole(practiceId, ["owner", "clinician"]);
  const label = PROVIDERS.find((p) => p.key === provider)!.label;
  const token = await accessToken(practiceId, userId, provider).catch(() => null);

  if (!token) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold">Import from {label}</h1>
        <a href={`/api/connectors/${provider}/start?practice=${practiceId}`} className="inline-block rounded-md bg-brand px-4 py-2 text-sm text-white">
          Connect {label}
        </a>
      </div>
    );
  }

  const { source: src, live } = source(provider);
  let list: Awaited<ReturnType<typeof src.listImages>> = { items: [], next: null };
  let error: string | null = null;
  try {
    list = await src.listImages(token, cursor ?? null);
  } catch (err) {
    error = (err as Error).message;
  }

  const supabase = await createClient();
  const [{ data: vault }, { data: patients }] = await Promise.all([
    supabase.from("practice_vault").select("enabled").eq("practice_id", practiceId).maybeSingle(),
    supabase.from("vault_patients").select("id, label").eq("practice_id", practiceId).is("shredded_at", null),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/app/${practiceId}/media`} className="text-sm text-slate/80 hover:text-brand">
          ← Clinical photos
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">Import from {label}</h1>
        {!live && (
          <p className="mt-1 text-sm text-amber-800">
            Sandbox: these are synthetic sample images. Add the {label} app keys in Vercel to browse your real account.
          </p>
        )}
      </div>
      {error ? (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}. Try disconnecting and reconnecting.</p>
      ) : (
        <ImportPicker practiceId={practiceId} provider={provider} items={list.items} vaultEnabled={Boolean(vault?.enabled)} patients={patients ?? []} />
      )}
      {list.next && (
        <Link href={`/app/${practiceId}/media/import/${provider}?cursor=${encodeURIComponent(list.next)}`} className="text-sm text-brand underline">
          Next page →
        </Link>
      )}
    </div>
  );
}
