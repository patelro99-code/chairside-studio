import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";

/**
 * Public short-link redirect. Uses only the publishable key and a SECURITY
 * DEFINER RPC that records one pseudonymous event. No cookies, no IP stored:
 * unique visitors are counted with a hash of (IP, user agent, day, secret salt).
 */
function device(ua: string): "mobile" | "tablet" | "desktop" | "bot" | "unknown" {
  if (!ua) return "unknown";
  if (/bot|crawler|spider|preview|facebookexternalhit|slurp|bingpreview/i.test(ua)) return "bot";
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/mobi|iphone|android/i.test(ua)) return "mobile";
  return "desktop";
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ua = req.headers.get("user-agent") ?? "";
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const day = new Date().toISOString().slice(0, 10);
  // Fails closed: without its own secret salt, unique visitors are not counted (the redirect still works,
  // so printed QR codes never break). A guessable salt would make the daily hash reversible.
  const salt = process.env.LINK_HASH_SALT;
  const visitor = ip && salt && salt.length >= 16 ? createHash("sha256").update(`${salt}|${day}|${ip}|${ua}`).digest("hex") : null;
  let referrerHost: string | null = null;
  try {
    referrerHost = req.headers.get("referer") ? new URL(req.headers.get("referer")!).host : null;
  } catch {
    referrerHost = null;
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const { data } = await supabase.rpc("resolve_short_link", {
    p_slug: slug.toLowerCase(),
    p_channel: req.nextUrl.searchParams.get("q") === "1" ? "qr" : "link",
    p_device: device(ua),
    p_referrer_host: referrerHost,
    p_country: req.headers.get("x-vercel-ip-country"),
    p_visitor_hash: visitor,
  });
  if (typeof data !== "string" || !/^https?:\/\//.test(data)) {
    return new NextResponse("This link isn't active.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  // Our own treatment pages learn which link or QR brought the visitor, for the enquiry form.
  let target = data;
  try {
    const u = new URL(data);
    if (u.host === new URL(appUrl()).host && u.pathname.startsWith("/t/")) {
      u.searchParams.set("via", slug.toLowerCase());
      u.searchParams.set("c", req.nextUrl.searchParams.get("q") === "1" ? "qr" : "link");
      target = u.toString();
    }
  } catch {
    // keep the stored destination
  }
  return NextResponse.redirect(target, { status: 302, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
