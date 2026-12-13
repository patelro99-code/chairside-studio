import { NextResponse, type NextRequest } from "next/server";
import { buildKitPack } from "@/lib/kit-review";
import { requirePracticeRole } from "@/lib/practice";

export const maxDuration = 300;

/** Download a campaign kit as one ZIP. Clinical kits only once approved (see planPack). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ practiceId: string; kitId: string }> }) {
  const { practiceId, kitId } = await params;
  await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  if (!/^[0-9a-f-]{36}$/.test(kitId)) return new NextResponse("Not found", { status: 404 });
  const r = await buildKitPack(practiceId, kitId);
  if (!r.ok) return new NextResponse(r.message, { status: 409, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new NextResponse(new Uint8Array(r.bytes), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${r.filename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
