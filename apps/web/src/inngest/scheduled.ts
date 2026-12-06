import { runAllWeeklyPacks } from "@/lib/studio";
import { processDuePosts, refreshMetrics } from "@/lib/social";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllWatchFolders } from "@/lib/watch";
import { inngest } from "./client";

export const publishDuePosts = inngest.createFunction(
  { id: "social-publish-due", name: "Social: confirm due posts", triggers: [{ cron: "*/5 * * * *" }], retries: 1 },
  async ({ step }) => step.run("process", () => processDuePosts()),
);

export const refreshEngagement = inngest.createFunction(
  { id: "social-refresh-metrics", name: "Social: refresh engagement", triggers: [{ cron: "15 */6 * * *" }], retries: 1 },
  async ({ step }) => {
    const practices = await step.run("practices", async () => {
      const { data } = await createAdminClient().from("practice_social").select("practice_id").eq("provider", "ayrshare");
      return (data ?? []).map((r) => r.practice_id as string);
    });
    let n = 0;
    for (const id of practices) n += await step.run(`metrics-${id}`, () => refreshMetrics(id));
    return { rows: n };
  },
);

export const syncWatchFolders = inngest.createFunction(
  { id: "watch-folder-sync", name: "Watch Folder: import new photos", triggers: [{ cron: "*/5 * * * *" }], retries: 1, concurrency: [{ limit: 1 }] },
  async ({ step }) => step.run("sync", () => syncAllWatchFolders()),
);

export const weeklyAutopilot = inngest.createFunction(
  { id: "autopilot-weekly-pack", name: "Autopilot: weekly goodwill pack", triggers: [{ cron: "TZ=Europe/London 15 7 * * 1" }], retries: 1, concurrency: [{ limit: 1 }] },
  async ({ step }) => step.run("packs", () => runAllWeeklyPacks()),
);
