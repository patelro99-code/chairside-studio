"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/auth";
import { pollAll } from "@/lib/ingest";
import { withHeartbeat } from "@/lib/ops";
import { renewDueChannels } from "@/lib/push";

/** Founder "Run now": the poll + channel renewal the schedulers would run. Works with no keys set. */
export async function runAutomationsNow(): Promise<{ ok: boolean; message: string }> {
  await requireSuperAdmin();
  try {
    const poll = await withHeartbeat("cloud_poll", () => pollAll());
    const push = await withHeartbeat("channel_renewal", () => renewDueChannels());
    revalidatePath("/admin/integrations");
    return { ok: true, message: `Checked folders: ${poll.listed} file${poll.listed === 1 ? "" : "s"} listed, ${poll.queued} new, ${poll.retried} retried; renewed ${push.renewed} channel${push.renewed === 1 ? "" : "s"}.` };
  } catch (err) {
    revalidatePath("/admin/integrations");
    return { ok: false, message: `Stopped: ${(err as Error).message}` };
  }
}
