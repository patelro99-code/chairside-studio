import { FORMATS, framesFor, type ContentBody, type ContentFormat } from "@chairside/content";
import { allowanceFor, providers } from "@/lib/ai-media";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { loadTestimonialCases, loadVideoBrand } from "@/lib/testimonials";
import { VideoStudio, type DesignChoice } from "./video-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Video studio · Arc" };

const MOTION_FORMATS: ContentFormat[] = ["reel", "story", "carousel", "tv_video", "social_post"];

export default async function VideoPage({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ item?: string }> }) {
  const { practiceId } = await params;
  const { item: focus } = await searchParams;
  const { role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const [brand, cases, allowance, { data: items }] = await Promise.all([
    loadVideoBrand(practiceId),
    loadTestimonialCases(practiceId),
    allowanceFor(practiceId),
    supabase.from("content_items").select("id, format, topic, body, status, updated_at").eq("practice_id", practiceId).in("format", MOTION_FORMATS).neq("status", "archived").order("created_at", { ascending: false }).limit(24),
  ]);
  const designs: DesignChoice[] = (items ?? []).map((r) => {
    const format = r.format as ContentFormat;
    const frames = framesFor(format, r.body as ContentBody).slice(0, 8);
    const base = `/app/${practiceId}/content/${r.id}/download`;
    const v = encodeURIComponent(r.updated_at as string);
    return {
      id: r.id as string,
      label: `${FORMATS[format].label.replace(/ \(.*\)$/, "")}: ${r.topic as string}`,
      approved: r.status === "approved" || r.status === "scheduled" || r.status === "published",
      landscape: format === "tv_video",
      frames: frames.map((_, i) => `${base}/frame-${i}.png?v=${v}`),
      thumb: `${base}/frame-0.svg?inline=1&v=${v}`,
      name: (r.topic as string).slice(0, 40),
      script: frames
        .map((f) => [f.heading, f.body].filter(Boolean).join(". "))
        .join(" ")
        .replace(/\s+/g, " ")
        .slice(0, 1000),
    };
  });
  const canExportTestimonials = role === "owner" || role === "clinician" || role === "super_admin";
  return (
    <main className="mx-auto max-w-6xl px-5 pb-24 pt-8 sm:px-8">
      <h1 className="font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">Video studio</h1>
      <p className="mt-3 max-w-2xl text-lg text-slate">Join and trim clips, set the look, add captions, words and your closing card, or turn any design into a Reel with a voiceover. Patient footage is edited on this computer and never uploaded.</p>
      <VideoStudio practiceId={practiceId} brand={brand} cases={cases} designs={designs} focus={focus ?? null} canExportTestimonials={canExportTestimonials} voice={{ on: providers().elevenlabs, ...allowance.voiceover }} aiVideo={{ on: providers().runway, ...allowance.video_gen }} />
    </main>
  );
}
