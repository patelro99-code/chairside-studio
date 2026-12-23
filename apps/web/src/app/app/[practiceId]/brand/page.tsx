import { googleFontsHref, BRAND_COLUMNS, type BrandProfile } from "@/lib/brand/profile";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { BrandEditor } from "./brand-editor";
import { LogoUploader } from "./logo-uploader";

export const dynamic = "force-dynamic";
export const metadata = { title: "Brand kit · Arc" };

export default async function BrandPage({
  params,
  searchParams,
}: {
  params: Promise<{ practiceId: string }>;
  searchParams: Promise<{ imported?: string }>;
}) {
  const { practiceId } = await params;
  const { imported } = await searchParams;
  const { practice, role } = await requirePractice(practiceId);
  const canEdit = role === "owner" || role === "marketing" || role === "super_admin";

  const supabase = await createClient();
  const { data } = await supabase.from("practice_brand_profiles").select(BRAND_COLUMNS).eq("practice_id", practiceId).single();
  const brand = data as BrandProfile;

  const slots = ["primary", "light", "dark", "icon"] as const;
  const logoUrls: Record<string, string | null> = {};
  for (const slot of slots) {
    const path = brand[`logo_${slot}_path`];
    logoUrls[slot] = path ? (await supabase.storage.from("brand-assets").createSignedUrl(path, 3600)).data?.signedUrl ?? null : null;
  }
  const report = brand.extraction_report as { confidence?: number; notes?: string[]; warnings?: string[] } | null;

  return (
    <div className="space-y-8">
      <link rel="stylesheet" href={googleFontsHref([brand.heading_font, brand.body_font])} />
      <div>
        <h1 className="text-2xl font-semibold">Brand kit</h1>
        <p className="mt-1 text-sm text-slate">
          Every post, video, leaflet and QR code uses these settings unless someone overrides the theme for a single asset.
          Version {brand.version} ·{" "}
          {brand.approved_at ? `approved ${new Date(brand.approved_at).toLocaleDateString("en-GB")}` : "not yet approved"}
        </p>
      </div>

      {imported && report && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <p className="font-medium">
            Imported from {brand.website_url ?? "your details"} · confidence {Math.round((report.confidence ?? 0) * 100)}%
          </p>
          <p className="mt-1">Check the colours, fonts and tone below, adjust anything that isn&apos;t quite right, then approve.</p>
          {[...(report.notes ?? []), ...(report.warnings ?? [])].length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs">
              {[...(report.notes ?? []), ...(report.warnings ?? [])].map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section>
        <h2 className="font-semibold">Logos</h2>
        <div className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
          {slots.map((slot) => (
            <LogoUploader key={slot} practiceId={practiceId} slot={slot} currentUrl={logoUrls[slot]} canEdit={canEdit} />
          ))}
        </div>
      </section>

      <BrandEditor practiceId={practiceId} practiceName={practice.name} brand={brand} logoUrl={logoUrls.primary} canEdit={canEdit} />
    </div>
  );
}
