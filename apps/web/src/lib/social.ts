import "server-only";
import { ayrsharePostBody, framesFor, type ContentFormat, type Platform } from "@chairside/content";
import { ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { framePng, frameSvgs } from "@/lib/content/output";
import { shortUrlFor } from "@/lib/links";
import { createAdminClient } from "@/lib/supabase/admin";
import { openToken, sealToken } from "@/lib/vault";

/**
 * Social publishing through Ayrshare (one Business "profile" per practice).
 * Live with AYRSHARE_API_KEY; account linking additionally needs
 * AYRSHARE_PRIVATE_KEY + AYRSHARE_DOMAIN. Without keys, posts are queued and
 * marked "published (simulated)" at their time, so the workflow is testable.
 */
const API = "https://api.ayrshare.com/api";

export function ayrshareConfigured(): boolean {
  return Boolean(process.env.AYRSHARE_API_KEY?.trim());
}

async function ayr<T>(path: string, init: RequestInit & { profileKey?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${process.env.AYRSHARE_API_KEY}`, "content-type": "application/json" };
  if (init.profileKey) headers["Profile-Key"] = init.profileKey;
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  const body = (await res.json().catch(() => ({}))) as T & { status?: string; message?: string };
  if (!res.ok || body.status === "error") throw new Error(`Ayrshare ${path}: ${body.message ?? res.status}`);
  return body;
}

const keyCtx = (practiceId: string) => `ayrshare:${practiceId}`;

async function profileKey(practiceId: string, practiceName: string): Promise<string> {
  const db = createAdminClient();
  const { data } = await db.from("practice_social").select("profile_key_ciphertext, provider").eq("practice_id", practiceId).maybeSingle();
  if (data?.profile_key_ciphertext && data.provider === "ayrshare") return openToken(data.profile_key_ciphertext, keyCtx(practiceId));
  const created = await ayr<{ profileKey: string }>("/profiles", { method: "POST", body: JSON.stringify({ title: `${practiceName} (${practiceId.slice(0, 8)})` }) });
  await db.from("practice_social").upsert({ practice_id: practiceId, provider: "ayrshare", profile_key_ciphertext: sealToken(created.profileKey, keyCtx(practiceId)) });
  return created.profileKey;
}

/** URL where the practice links its social accounts (Ayrshare-hosted). */
export async function socialLinkUrl(practiceId: string, practiceName: string): Promise<string | null> {
  if (!ayrshareConfigured() || !process.env.AYRSHARE_PRIVATE_KEY || !process.env.AYRSHARE_DOMAIN) return null;
  const key = await profileKey(practiceId, practiceName);
  const r = await ayr<{ url: string }>("/profiles/generateJWT", {
    method: "POST",
    body: JSON.stringify({ domain: process.env.AYRSHARE_DOMAIN, privateKey: process.env.AYRSHARE_PRIVATE_KEY.replace(/\\n/g, "\n"), profileKey: key, expiresIn: 30 }),
  });
  return r.url;
}

export async function refreshLinkedPlatforms(practiceId: string, practiceName: string): Promise<string[]> {
  if (!ayrshareConfigured()) return [];
  const key = await profileKey(practiceId, practiceName);
  const r = await ayr<{ activeSocialAccounts?: string[] }>("/user", { profileKey: key });
  const platforms = (r.activeSocialAccounts ?? []).map((p) => (p === "twitter" ? "x" : p === "gmb" ? "gbp" : p));
  await createAdminClient().from("practice_social").update({ platforms, linked_at: platforms.length ? new Date().toISOString() : null }).eq("practice_id", practiceId);
  return platforms;
}

/** Renders the item's frames to PNG, stores them privately, returns 7-day signed URLs for the publisher. */
async function mediaUrls(item: ContentItemRow, postId: string): Promise<{ paths: string[]; urls: string[] }> {
  const db = createAdminClient();
  if (item.edited_export_paths?.length) {
    const urls: string[] = [];
    for (const p of item.edited_export_paths.slice(0, 10)) {
      const { data } = await db.storage.from("published-media").createSignedUrl(p, 7 * 86400);
      if (data?.signedUrl) urls.push(data.signedUrl);
    }
    return { paths: item.edited_export_paths, urls };
  }
  let shortUrl: string | null = null;
  if (item.short_link_id) {
    const { data } = await db.from("short_links").select("slug").eq("id", item.short_link_id).maybeSingle();
    if (data) shortUrl = shortUrlFor(data.slug);
  }
  const svgs = await frameSvgs(item, shortUrl);
  const limit = item.format === "social_post" ? 1 : 10;
  const paths: string[] = [];
  const urls: string[] = [];
  for (const [i, svg] of svgs.slice(0, limit).entries()) {
    const path = `${item.practice_id}/${postId}/${i + 1}.png`;
    const { error } = await db.storage.from("published-media").upload(path, await framePng(svg), { contentType: "image/png", upsert: true });
    if (error) throw new Error(error.message);
    const { data } = await db.storage.from("published-media").createSignedUrl(path, 7 * 86400);
    paths.push(path);
    if (data?.signedUrl) urls.push(data.signedUrl);
  }
  return { paths, urls };
}

export async function schedulePost(p: { practiceId: string; practiceName: string; userId: string; itemId: string; platforms: Platform[]; caption: string; scheduledFor: Date }): Promise<string> {
  const db = createAdminClient();
  const { data } = await db.from("content_items").select(ITEM_COLUMNS).eq("id", p.itemId).eq("practice_id", p.practiceId).single();
  const item = data as ContentItemRow;
  const live = ayrshareConfigured();
  const { data: row, error } = await db
    .from("scheduled_posts")
    .insert({ practice_id: p.practiceId, content_item_id: p.itemId, platforms: p.platforms, caption: p.caption, scheduled_for: p.scheduledFor.toISOString(), provider: live ? "ayrshare" : "sandbox", created_by: p.userId || null })
    .select("id")
    .single();
  if (error || !row) throw new Error(error?.message ?? "Couldn't schedule");

  try {
    const media = await mediaUrls(item, row.id);
    await db.from("scheduled_posts").update({ media_paths: media.paths }).eq("id", row.id);
    if (live) {
      const key = await profileKey(p.practiceId, p.practiceName);
      const r = await ayr<{ id?: string; status?: string; postIds?: Array<{ platform: string; postUrl?: string }> }>("/post", {
        method: "POST",
        profileKey: key,
        body: JSON.stringify(ayrsharePostBody({ caption: p.caption, platforms: p.platforms, mediaUrls: media.urls, scheduledFor: p.scheduledFor, isVideo: false, altText: item.body.altText })),
      });
      const now = p.scheduledFor.getTime() <= Date.now() + 60_000;
      // Guarded on "still queued": consent may have been withdrawn while the post was being sent.
      const { data: kept } = await db
        .from("scheduled_posts")
        .update({
          provider_post_id: r.id ?? null,
          status: now ? "published" : "queued",
          published_at: now ? new Date().toISOString() : null,
          post_urls: Object.fromEntries((r.postIds ?? []).filter((x) => x.postUrl).map((x) => [x.platform, x.postUrl])),
          attempts: 1,
        })
        .eq("id", row.id)
        .eq("status", "queued")
        .select("id");
      if (!kept?.length && r.id) {
        // Withdrawn mid-send: the provider now has a post we must take back. Record it, then cancel there
        // (pending until confirmed, so the poll retries if this attempt fails).
        await db.from("scheduled_posts").update({ provider_post_id: r.id, status: "cancel_pending", cancel_requested_at: new Date().toISOString() }).eq("id", row.id);
        const { cancelProviderPosts } = await import("@/lib/consent");
        await cancelProviderPosts([{ id: row.id, practice_id: p.practiceId, provider: "ayrshare", provider_post_id: r.id, status: "cancel_pending" }]);
      }
    }
  } catch (err) {
    await db.from("scheduled_posts").update({ status: "failed", error: (err as Error).message.slice(0, 300), attempts: 1 }).eq("id", row.id);
    throw err;
  }
  return row.id;
}

/** Delete a post already scheduled at the provider (used when consent is withdrawn or expires). */
export async function cancelAtProvider(practiceId: string, providerPostId: string): Promise<void> {
  const { data: s } = await createAdminClient().from("practices").select("name").eq("id", practiceId).single();
  await ayr("/post", { method: "DELETE", profileKey: await profileKey(practiceId, s!.name), body: JSON.stringify({ id: providerPostId }) });
}

/** Has the provider already published this post? Returns its live URLs if so. */
export async function providerPublishedUrls(practiceId: string, providerPostId: string): Promise<Record<string, string> | null> {
  const { data: s } = await createAdminClient().from("practices").select("name").eq("id", practiceId).single();
  const r = await ayr<{ status?: string; postIds?: Array<{ platform: string; postUrl?: string }> }>(`/post/${encodeURIComponent(providerPostId)}`, { profileKey: await profileKey(practiceId, s!.name) });
  if (r.status === "success" || (r.postIds?.length ?? 0) > 0) return Object.fromEntries((r.postIds ?? []).filter((x) => x.postUrl).map((x) => [x.platform, x.postUrl!]));
  return null;
}

export async function cancelPost(practiceId: string, postId: string): Promise<void> {
  const db = createAdminClient();
  const { data } = await db.from("scheduled_posts").select("provider, provider_post_id, status").eq("id", postId).eq("practice_id", practiceId).single();
  if (!data || data.status !== "queued") return;
  if (data.provider === "ayrshare" && data.provider_post_id) {
    const { data: s } = await db.from("practices").select("name").eq("id", practiceId).single();
    await ayr("/post", { method: "DELETE", profileKey: await profileKey(practiceId, s!.name), body: JSON.stringify({ id: data.provider_post_id }) });
  }
  await db.from("scheduled_posts").update({ status: "cancelled" }).eq("id", postId);
}

/**
 * Moves due posts forward. Ayrshare publishes scheduled posts itself; here we
 * confirm their status. Sandbox posts are marked "published" (simulated).
 * Called by the Inngest cron and opportunistically when the schedule is viewed.
 */
export async function processDuePosts(practiceId?: string): Promise<number> {
  const db = createAdminClient();
  let q = db.from("scheduled_posts").select("id, practice_id, provider, provider_post_id").eq("status", "queued").lte("scheduled_for", new Date().toISOString()).limit(50);
  if (practiceId) q = q.eq("practice_id", practiceId);
  const { data } = await q;
  let n = 0;
  for (const p of data ?? []) {
    if (p.provider === "sandbox") {
      // C4: re-check consent at publish time (the database refuses too; this keeps the reason readable).
      const blocked = await consentBlockFor(p.id);
      if (blocked) {
        await db.from("scheduled_posts").update({ status: "cancelled", error: blocked.slice(0, 200) }).eq("id", p.id);
        continue;
      }
      await db.from("scheduled_posts").update({ status: "published", published_at: new Date().toISOString(), error: null }).eq("id", p.id);
      n++;
    } else if (ayrshareConfigured() && p.provider_post_id) {
      const blocked = await consentBlockFor(p.id);
      if (blocked) {
        await db.from("scheduled_posts").update({ status: "cancel_pending", cancel_requested_at: new Date().toISOString(), error: blocked.slice(0, 200) }).eq("id", p.id).eq("status", "queued");
        const { cancelProviderPosts } = await import("@/lib/consent");
        await cancelProviderPosts([{ id: p.id, practice_id: p.practice_id, provider: p.provider, provider_post_id: p.provider_post_id, status: "cancel_pending" }]);
        continue;
      }
      try {
        const { data: pr } = await db.from("practices").select("name").eq("id", p.practice_id).single();
        const r = await ayr<{ status?: string; postIds?: Array<{ platform: string; postUrl?: string }>; errors?: unknown[] }>(`/post/${encodeURIComponent(p.provider_post_id)}`, {
          profileKey: await profileKey(p.practice_id, pr!.name),
        });
        if (r.status === "success" || (r.postIds?.length ?? 0) > 0) {
          await db
            .from("scheduled_posts")
            .update({ status: "published", published_at: new Date().toISOString(), post_urls: Object.fromEntries((r.postIds ?? []).filter((x) => x.postUrl).map((x) => [x.platform, x.postUrl])) })
            .eq("id", p.id);
          n++;
        } else if (r.status === "error") {
          await db.from("scheduled_posts").update({ status: "failed", error: JSON.stringify(r.errors ?? "publish error").slice(0, 300) }).eq("id", p.id);
        }
      } catch (err) {
        console.error("post status check failed", (err as Error).message);
      }
    }
  }
  return n;
}

async function consentBlockFor(postId: string): Promise<string | null> {
  const db = createAdminClient();
  const { data } = await db.from("scheduled_posts").select("content_item_id").eq("id", postId).maybeSingle();
  if (!data?.content_item_id) return null;
  const { data: item } = await db.from("content_items").select("case_id, format").eq("id", data.content_item_id).maybeSingle();
  if (!item?.case_id) return null;
  const { consentCheck } = await import("@/lib/consent");
  return consentCheck(item.case_id as string, item.format as string);
}

/** Pull engagement for recently published live posts (no-op in sandbox: we never invent numbers). */
export async function refreshMetrics(practiceId: string): Promise<number> {
  if (!ayrshareConfigured()) return 0;
  const db = createAdminClient();
  const since = new Date(Date.now() - 60 * 86400_000).toISOString();
  const { data: posts } = await db.from("scheduled_posts").select("id, platforms, provider_post_id").eq("practice_id", practiceId).eq("status", "published").eq("provider", "ayrshare").gte("published_at", since).limit(40);
  const { data: pr } = await db.from("practices").select("name").eq("id", practiceId).single();
  let n = 0;
  for (const p of posts ?? []) {
    if (!p.provider_post_id) continue;
    try {
      const r = await ayr<Record<string, { analytics?: Record<string, number> }>>("/analytics/post", {
        method: "POST",
        profileKey: await profileKey(practiceId, pr!.name),
        body: JSON.stringify({ id: p.provider_post_id, platforms: p.platforms.map((x: string) => (x === "x" ? "twitter" : x)) }),
      });
      for (const [platform, v] of Object.entries(r)) {
        const a = v?.analytics;
        if (!a) continue;
        await db.from("post_metrics").insert({
          scheduled_post_id: p.id,
          practice_id: practiceId,
          platform,
          impressions: a.impressionsCount ?? a.impressions ?? null,
          reach: a.reachCount ?? a.reach ?? null,
          likes: a.likeCount ?? a.likes ?? a.reactions ?? null,
          comments: a.commentsCount ?? a.comments ?? null,
          shares: a.sharesCount ?? a.shares ?? a.retweetCount ?? null,
          saves: a.savedCount ?? null,
          clicks: a.clickCount ?? a.clicks ?? null,
          video_views: a.videoViews ?? a.views ?? null,
        });
        n++;
      }
    } catch (err) {
      console.error("metrics refresh failed", (err as Error).message);
    }
  }
  return n;
}

export function schedulable(format: ContentFormat): boolean {
  return ["social_post", "carousel", "story"].includes(format);
}

export { framesFor };
