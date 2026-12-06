import { NextResponse } from "next/server";
import { readAsset } from "@/lib/media/process";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

/** Streams an asset after an RLS check as the signed-in user. Vault files are decrypted here, never cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ practiceId: string; assetId: string; variant: string }> }) {
  const { practiceId, assetId, variant } = await params;
  if (!["original", "edited", "thumb"].includes(variant) || !/^[0-9a-f-]{36}$/.test(assetId)) return new NextResponse(null, { status: 404 });
  await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase.from("media_assets").select("id").eq("id", assetId).eq("practice_id", practiceId).maybeSingle();
  if (!data) return new NextResponse(null, { status: 404 });
  const file = await readAsset(assetId, variant as "original" | "edited" | "thumb");
  if (!file) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "content-type": file.contentType,
      "cache-control": "private, no-store",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
    },
  });
}
