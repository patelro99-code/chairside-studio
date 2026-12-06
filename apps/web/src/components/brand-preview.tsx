/** Live preview of brand tokens on a social post and a leaflet header. Compliance line always stays readable. */

export interface PreviewTokens {
  color_primary: string;
  color_secondary: string;
  color_accent: string;
  color_surface: string;
  color_text: string;
  heading_font: string;
  body_font: string;
  style_preset: string;
  logoUrl?: string | null;
  practiceName: string;
}

export function BrandPreview({ t }: { t: PreviewTokens }) {
  const radius = t.style_preset === "modern_bold" ? 4 : t.style_preset === "luxury_aesthetic" ? 0 : 14;
  const heading = { fontFamily: `"${t.heading_font}", system-ui, sans-serif`, color: t.color_primary };
  const body = { fontFamily: `"${t.body_font}", system-ui, sans-serif`, color: t.color_text };

  return (
    <div className="space-y-4">
      <div
        className="aspect-square w-full overflow-hidden border shadow-sm"
        style={{ background: t.color_surface, borderRadius: radius, borderColor: `${t.color_secondary}55` }}
      >
        <div className="flex h-full flex-col p-6">
          <div className="flex items-center justify-between">
            {t.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={t.logoUrl} alt="" className="h-8 max-w-[50%] object-contain" />
            ) : (
              <span className="text-sm font-semibold" style={heading}>
                {t.practiceName}
              </span>
            )}
            <span className="rounded-full px-3 py-1 text-xs font-medium" style={{ background: t.color_accent, color: t.color_text }}>
              Patient guide
            </span>
          </div>
          <div className="mt-auto">
            <h3 className="text-2xl font-semibold leading-tight" style={heading}>
              What happens after an implant is placed?
            </h3>
            <p className="mt-3 text-sm leading-relaxed" style={body}>
              Healing usually takes a few months while the bone bonds to the implant. We&apos;ll check in with you at every
              stage and answer any questions along the way.
            </p>
            <div className="mt-4 h-1 w-16 rounded" style={{ background: t.color_secondary }} />
          </div>
          <p className="mt-4 text-[10px] leading-snug" style={{ color: t.color_text, opacity: 0.85 }}>
            Dr A. Example, GDC 000000 · NHS &amp; private · Individual results vary.
          </p>
        </div>
      </div>

      <div className="overflow-hidden border shadow-sm" style={{ borderRadius: radius, borderColor: `${t.color_secondary}55` }}>
        <div className="px-5 py-4" style={{ background: t.color_primary }}>
          <p className="text-lg font-semibold" style={{ fontFamily: heading.fontFamily, color: t.color_surface }}>
            Caring for your new implant
          </p>
        </div>
        <div className="px-5 py-3 text-sm" style={{ ...body, background: t.color_surface }}>
          A4 leaflet header preview
        </div>
      </div>
    </div>
  );
}
