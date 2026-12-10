import "server-only";
import type { DrawerState } from "@/components/settings-drawer";
import { workspaceFlags } from "@/lib/billing";
import { PROVIDERS, source } from "@/lib/media/connections";
import type { PracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

/** Everything the Settings drawer shows, for any page inside a practice. */
export async function loadDrawerState(practiceId: string, role: PracticeRole | "super_admin", userId: string): Promise<DrawerState> {
  const supabase = await createClient();
  const isOwner = role === "owner" || role === "super_admin";
  const isClinical = isOwner || role === "clinician";
  const [{ data: extra }, { data: watch }, { data: conns }, flags] = await Promise.all([
    supabase.from("practices").select("autopilot_weekly, autopilot_mode").eq("id", practiceId).single(),
    supabase
      .from("folder_mappings")
      .select("folder_name, last_synced_at, last_error, auto_detected, cloud_connections(provider)")
      .eq("practice_id", practiceId)
      .eq("enabled", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("media_connections").select("provider").eq("practice_id", practiceId).eq("user_id", userId),
    workspaceFlags(practiceId),
  ]);
  const connected = new Set((conns ?? []).map((c) => c.provider));
  return {
    practiceId,
    isOwner,
    isClinical,
    showBilling: flags.show_billing,
    pro: flags.pro,
    autopilotWeekly: Boolean(extra?.autopilot_weekly),
    autopilotMode: (extra?.autopilot_mode as "one_tap" | "full") ?? "one_tap",
    watch: watch
      ? {
          folder: watch.folder_name,
          provider: (watch.cloud_connections as unknown as { provider: string } | null)?.provider ?? "cloud",
          lastSynced: watch.last_synced_at,
          error: watch.last_error,
          auto: watch.auto_detected,
        }
      : null,
    connections: PROVIDERS.map((p) => ({ provider: p.key, label: p.label, live: source(p.key).live, connected: connected.has(p.key) })),
    sandboxPhotos: !PROVIDERS.some((p) => source(p.key).live),
  };
}
