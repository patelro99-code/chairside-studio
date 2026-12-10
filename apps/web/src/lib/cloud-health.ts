export type Health = "green" | "amber" | "red" | "pending" | "paused";

/** Mirrors public.folder_mapping_health() for rendering without a round trip. */
export function mappingHealth(m: { enabled: boolean; last_synced_at: string | null; last_error: string | null }, connectionStatus: string, now = Date.now()): Health {
  if (!m.enabled) return "paused";
  if (connectionStatus !== "active" || m.last_error) return "red";
  if (!m.last_synced_at) return "pending";
  if (Date.parse(m.last_synced_at) < now - 30 * 60_000) return "amber";
  return "green";
}
