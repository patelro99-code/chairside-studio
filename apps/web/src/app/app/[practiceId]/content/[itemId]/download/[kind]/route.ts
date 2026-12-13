import { NextResponse, type NextRequest } from "next/server";
import { ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { framePng, frameSvgs, leafletPdf, newsletterHtml, qrFor } from "@/lib/content/output";
import { readEditedFrame } from "@/lib/editors";
import { shortUrlFor } from "@/lib/links";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/**
 * Renders on demand: frame-N.svg / frame-N.png, leaflet.pdf, newsletter.html, qr.svg / qr.png.
 * Drafts are watermarked "DRAFT" in the filename so unapproved assets aren't mistaken for final ones.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ practiceId: string; itemId: string; kind: string }> }) {
  const { practiceId, itemId, kind } = await params;
  await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select(ITEM_COLUMNS).eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  if (!data) return new NextResponse(null, { status: 404 });
  const item = data as ContentItemRow;
  let shortUrl: string | null = null;
  if (item.short_link_id) {
    const { data: link } = await supabase.from("short_links").select("slug").eq("id", item.short_link_id).maybeSingle();
    if (link) shortUrl = shortUrlFor(link.slug);
  }
  const base = `${item.topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}${item.status === "approved" ? "" : "-DRAFT"}`;
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  // A patient's photos leave Chairside only where the consent covers that use. Once consent is withdrawn
  // or expired, even the in-Studio preview of the design stops (the clinical record itself is unaffected).
  if (item.case_id) {
    const { consentCheck } = await import("@/lib/consent");
    const blocked = await consentCheck(item.case_id, inline ? null : item.format);
    if (blocked) return new NextResponse(blocked, { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" } });
  }
  const headers = (type: string, name: string) => ({
    "content-type": type,
    "cache-control": "private, no-store",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
  });

  const frame = /^frame-(\d+)\.(svg|png)$/.exec(kind);
  // A design edited in Canva / Adobe Express replaces the rendered frames.
  if (frame && item.edited_export_paths?.length) {
    const edited = await readEditedFrame(item, Number(frame[1]));
    if (!edited) return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(edited.bytes), { headers: headers(edited.contentType, `${base}-${Number(frame[1]) + 1}.${edited.contentType === "image/png" ? "png" : "jpg"}`) });
  }
  if (frame) {
    const svgs = await frameSvgs(item, shortUrl);
    const i = Number(frame[1]);
    if (!svgs[i]) return new NextResponse(null, { status: 404 });
    if (frame[2] === "svg") return new NextResponse(svgs[i], { headers: headers("image/svg+xml", `${base}-${i + 1}.svg`) });
    return new NextResponse(new Uint8Array(await framePng(svgs[i])), { headers: headers("image/png", `${base}-${i + 1}.png`) });
  }
  if (kind === "leaflet.pdf") {
    return new NextResponse(new Uint8Array(await leafletPdf(item, shortUrl)), { headers: headers("application/pdf", `${base}-${item.paper_size ?? "A4"}.pdf`) });
  }
  if (kind === "newsletter.html") {
    return new NextResponse(await newsletterHtml(item, shortUrl, null), { headers: headers("text/html; charset=utf-8", `${base}.html`) });
  }
  if ((kind === "qr.svg" || kind === "qr.png") && shortUrl) {
    const out = await qrFor(item, shortUrl, kind === "qr.svg" ? "svg" : "png");
    return typeof out === "string"
      ? new NextResponse(out, { headers: headers("image/svg+xml", `${base}-qr.svg`) })
      : new NextResponse(new Uint8Array(out), { headers: headers("image/png", `${base}-qr.png`) });
  }
  return new NextResponse(null, { status: 404 });
}
