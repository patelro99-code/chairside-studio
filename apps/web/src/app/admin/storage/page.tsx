import { requireSuperAdmin } from "@/lib/auth";
import { mappingHealth, providerLabel, type CloudProvider } from "@/lib/cloud";
import { PROVIDERS, source } from "@/lib/media/connections";
import { createAdminClient } from "@/lib/supabase/admin";
import { IngestionFeed } from "./feed";
import { ConnectionRow, MappingRow, MapFolder, type ConnectionView, type MappingView } from "./storage-ui";

export const dynamic = "force-dynamic";

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default async function StoragePage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  await requireSuperAdmin();
  const { connected, error } = await searchParams;
  const db = createAdminClient();
  const [{ data: conns }, { data: maps }, { data: practices }] = await Promise.all([
    db.from("cloud_connections").select("id, owner_kind, practice_id, provider, account_label, live, status, last_error, created_at, push_status, push_expires_at, last_notification_at, quota_used_bytes, quota_total_bytes, quota_checked_at").neq("status", "revoked").order("created_at"),
    db.from("folder_mappings").select("id, connection_id, practice_id, folder_name, purpose, enabled, last_synced_at, last_event_at, last_error, file_count").order("created_at"),
    db.from("practices").select("id, name").order("name"),
  ]);
  const practiceName = new Map((practices ?? []).map((p) => [p.id as string, p.name as string]));
  const connById = new Map((conns ?? []).map((c) => [c.id as string, c]));

  const connections: ConnectionView[] = (conns ?? []).map((c) => ({
    id: c.id,
    owner: c.owner_kind === "founder" ? "Founder" : (practiceName.get(c.practice_id) ?? "Practice"),
    ownerKind: c.owner_kind,
    practiceId: c.practice_id,
    provider: providerLabel(c.provider as CloudProvider),
    account: c.account_label ?? (c.live ? "Connected account" : "Sandbox samples"),
    live: c.live,
    status: c.status,
    error: c.last_error,
    folders: (maps ?? []).filter((m) => m.connection_id === c.id).length,
    push: c.push_status,
    pushExpires: c.push_expires_at,
    lastNotification: ago(c.last_notification_at),
    quotaUsed: c.quota_used_bytes,
    quotaTotal: c.quota_total_bytes,
    quotaChecked: c.quota_checked_at ? ago(c.quota_checked_at) : null,
  }));

  const mappings: MappingView[] = (maps ?? []).map((m) => {
    const c = connById.get(m.connection_id);
    return {
      id: m.id,
      practice: practiceName.get(m.practice_id) ?? "Unknown practice",
      folder: m.folder_name,
      purpose: m.purpose,
      source: c ? `${providerLabel(c.provider as CloudProvider)} · ${c.owner_kind === "founder" ? "founder" : "practice"} account` : "Disconnected account",
      enabled: m.enabled,
      health: mappingHealth(m, c?.status ?? "revoked"),
      lastSynced: ago(m.last_synced_at),
      lastEvent: m.last_event_at ? ago(m.last_event_at) : null,
      sandbox: c?.provider === "sandbox" || !c?.live,
      push: c?.push_status ?? "off",
      files: m.file_count,
      error: m.last_error,
    };
  });

  return (
    <div className="space-y-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Storage</h1>
          <p className="mt-1 text-sm text-stone-500">Cloud accounts and the folders that feed each practice. New photos in a mapped folder flow in automatically.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {PROVIDERS.map((p) => (
            <a key={p.key} href={`/api/connectors/${p.key}/start?purpose=founder`} className="rounded-full bg-white px-4 py-2 text-sm ring-1 ring-line hover:ring-stone-300">
              + {p.label}
              {!source(p.key).live && <span className="ml-1 text-xs text-stone-400">(sandbox)</span>}
            </a>
          ))}
        </div>
      </div>

      {connected && <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{providerLabel(connected as CloudProvider)} connected. Map one of its folders below.</p>}
      {error && <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-900">{providerLabel(error as CloudProvider)} didn&apos;t connect. Please try again.</p>}

      <section>
        <h2 className="text-sm font-medium text-stone-500">Folder mappings</h2>
        {mappings.length ? (
          <div className="mt-3 overflow-hidden rounded-3xl bg-white ring-1 ring-line">
            {mappings.map((m) => (
              <MappingRow key={m.id} m={m} />
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-3xl bg-white px-5 py-6 text-sm text-stone-500 ring-1 ring-line">No folders mapped yet. Connect an account, then map a folder to a practice.</p>
        )}
      </section>

      <section>
        <h2 className="text-sm font-medium text-stone-500">Live ingestion</h2>
        <p className="mt-1 text-xs text-stone-400">Every file, from arrival to finished. File names are never stored; each file shows a short reference.</p>
        <IngestionFeed practices={(practices ?? []).map((p) => ({ id: p.id, name: p.name }))} />
      </section>

      <section>
        <h2 className="text-sm font-medium text-stone-500">Map a folder</h2>
        <MapFolder connections={connections} practices={(practices ?? []).map((p) => ({ id: p.id, name: p.name }))} />
      </section>

      <section>
        <h2 className="text-sm font-medium text-stone-500">Connected accounts</h2>
        <p className="mt-1 text-xs text-stone-400">
          Practice accounts appear here once someone at the practice connects their cloud storage in Settings. Patient photos then stay in the practice&apos;s own account.
        </p>
        <div className="mt-3 overflow-hidden rounded-3xl bg-white ring-1 ring-line">
          {connections.length ? connections.map((c) => <ConnectionRow key={c.id} c={c} />) : <p className="px-5 py-6 text-sm text-stone-500">No accounts connected yet.</p>}
        </div>
      </section>
    </div>
  );
}
