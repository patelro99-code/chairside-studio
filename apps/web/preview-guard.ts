/** The live database's project reference. It's part of a public web address, not a secret. */
const LIVE = "qwrgydmaxykggemmifaw";

/** Stops a Vercel preview from being built against live data, whatever the settings say. */
export function assertPreviewIsNotLive(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "production" && (env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(LIVE))
    throw new Error("This preview points at the live database. Give previews their own test database in Vercel, Settings, Environment Variables.");
}
