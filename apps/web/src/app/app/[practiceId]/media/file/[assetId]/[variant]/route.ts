import { NextResponse } from "next/server";
import { readAsset } from "@/lib/media/process";
import { readEditBase, readStyledBest } from "@/lib/photo-edits";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

const CLINICAL_ROLES: readonly string[] = ["owner", "clinician"];

/** Streams an asset after an RLS check as the signed-in user. Vault files are decrypted here, never cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ practiceId: string; assetId: string; variant: string }> }) {
  const { practiceId, assetId, variant } = await params;
  if (!["original", "edited", "thumb", "base", "best"].includes(variant) || !/^[0-9a-f-]{36}$/.test(assetId)) return new NextResponse(null, { status: 404 });
  const ctx = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase.from("media_assets").select("id").eq("id", assetId).eq("practice_id", practiceId).maybeSingle();
  if (!data) return new NextResponse(null, { status: 404 });
  // Purpose limitation: a patient-case photo whose consent is missing, withdrawn or expired is visible
  // only to the practice's clinicians and owner (who may need it for the clinical record). Allowlist, so a
  // new role is refused by default; consent is read live from the ledger, not the stored status.
  if (!CLINICAL_ROLES.includes(ctx.role)) {
    const admin = createAdminClient();
    const { data: cases } = await admin
      .from("clinical_cases")
      .select("id")
      .eq("practice_id", practiceId)
      .or(`before_asset_ids.cs.{${assetId}},after_asset_ids.cs.{${assetId}},other_asset_ids.cs.{${assetId}}`);
    for (const c of cases ?? []) {
      const { data: active, error } = await admin.rpc("case_consent_active", { p_case_id: c.id as string });
      if (error || active !== true) {
        return new NextResponse("This patient's consent isn't active, so their photos are only visible to clinicians.", {
          status: 403,
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
        });
      }
    }
  }
  const file =
    variant === "base" ? await readEditBase(assetId) : variant === "best" ? await readStyledBest(assetId) : await readAsset(assetId, variant as "original" | "edited" | "thumb");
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
