"use client";

import { useActionState, useState } from "react";
import { BrandPreview } from "@/components/brand-preview";
import { FONT_CHOICES, STYLE_PRESETS, googleFontsHref, type BrandProfile } from "@/lib/brand/profile";
import { saveBrand, suggestFromLogo, type BrandActionState } from "./actions";

const COLOR_FIELDS = [
  ["color_primary", "Primary"],
  ["color_secondary", "Secondary"],
  ["color_accent", "Accent"],
  ["color_surface", "Background"],
  ["color_text", "Text"],
] as const;

export function BrandEditor({
  practiceId,
  practiceName,
  brand,
  logoUrl,
  canEdit,
}: {
  practiceId: string;
  practiceName: string;
  brand: BrandProfile;
  logoUrl: string | null;
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState<BrandActionState, FormData>(saveBrand.bind(null, practiceId), {
    ok: false,
    message: null,
  });
  const [tokens, setTokens] = useState({
    color_primary: brand.color_primary,
    color_secondary: brand.color_secondary,
    color_accent: brand.color_accent,
    color_surface: brand.color_surface,
    color_text: brand.color_text,
    heading_font: brand.heading_font,
    body_font: brand.body_font,
    style_preset: brand.style_preset,
  });
  const [logoColors, setLogoColors] = useState<string[]>([]);
  const set = (k: keyof typeof tokens) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setTokens((t) => ({ ...t, [k]: e.target.value.toUpperCase().startsWith("#") ? e.target.value.toUpperCase() : e.target.value }));
  const tone = brand.tone_of_voice ?? {};
  const fonts = [...new Set([...FONT_CHOICES, brand.heading_font, brand.body_font])];

  return (
    <form action={action} className="grid gap-8 lg:grid-cols-[1fr_360px]">
      <link rel="stylesheet" href={googleFontsHref([tokens.heading_font, tokens.body_font])} />
      <fieldset disabled={!canEdit || pending} className="space-y-8">
        <section>
          <div className="flex items-baseline justify-between">
            <h2 className="font-semibold">Colours</h2>
            {canEdit && logoUrl && (
              <button
                type="button"
                className="text-xs text-brand underline"
                onClick={async () => setLogoColors((await suggestFromLogo(practiceId)).colors)}
              >
                Suggest from logo
              </button>
            )}
          </div>
          {logoColors.length > 0 && (
            <p className="mt-2 flex items-center gap-2 text-xs text-stone-600">
              From your logo:
              {logoColors.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={`Use ${c} as primary`}
                  onClick={() => setTokens((t) => ({ ...t, color_primary: c }))}
                  className="h-5 w-5 rounded border border-stone-300"
                  style={{ background: c }}
                />
              ))}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {COLOR_FIELDS.map(([key, label]) => (
              <label key={key} className="block text-sm">
                <span className="text-stone-600">{label}</span>
                <div className="mt-1 flex items-center gap-2">
                  <input type="color" value={tokens[key]} onChange={set(key)} className="h-9 w-10 rounded border border-stone-300" />
                  <input
                    name={key}
                    value={tokens[key]}
                    onChange={set(key)}
                    pattern="#[0-9A-Fa-f]{6}"
                    className="w-full rounded border border-stone-300 px-2 py-1 font-mono text-xs"
                  />
                </div>
              </label>
            ))}
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="font-medium">Heading font</span>
            <select name="heading_font" value={tokens.heading_font} onChange={set("heading_font")} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
              {fonts.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">Body font</span>
            <select name="body_font" value={tokens.body_font} onChange={set("body_font")} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
              {fonts.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">Visual style</span>
            <select name="style_preset" value={tokens.style_preset} onChange={set("style_preset")} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
              {STYLE_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section>
          <h2 className="font-semibold">Tone of voice</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-4">
            <label className="block text-sm">
              <span className="text-stone-600">Formality</span>
              <select name="formality" defaultValue={tone.formality ?? "warm_professional"} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
                <option value="friendly">Friendly</option>
                <option value="warm_professional">Warm professional</option>
                <option value="formal">Formal</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Voice</span>
              <select name="person" defaultValue={tone.person ?? "we"} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
                <option value="we">“We” (the practice)</option>
                <option value="i">“I” (a clinician)</option>
                <option value="third">Third person</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Spelling</span>
              <select name="spelling" defaultValue={tone.spelling ?? "en-GB"} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
                <option value="en-GB">British English</option>
                <option value="en-US">US English</option>
                <option value="en-AU">Australian English</option>
                <option value="pt-PT">Português (PT)</option>
                <option value="pt-BR">Português (BR)</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Reading age</span>
              <input name="reading_age" type="number" min={8} max={18} defaultValue={tone.reading_age ?? 12} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
            </label>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="text-stone-600">Always (one per line)</span>
              <textarea name="tone_do" rows={4} defaultValue={(tone.do ?? []).join("\n")} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Never (one per line)</span>
              <textarea name="tone_avoid" rows={4} defaultValue={(tone.avoid ?? []).join("\n")} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
            </label>
          </div>
          <p className="mt-2 text-xs text-stone-500">
            Regulatory wording (GDC numbers, NHS/private status, required warnings) is always added on top of your tone.
          </p>
        </section>

        <section>
          <h2 className="font-semibold">Website and social</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm sm:col-span-2">
              <span className="text-stone-600">Website</span>
              <input name="website_url" defaultValue={brand.website_url ?? ""} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
            </label>
            {(["instagram", "facebook", "tiktok", "linkedin"] as const).map((k) => (
              <label key={k} className="block text-sm">
                <span className="capitalize text-stone-600">{k}</span>
                <input name={k} defaultValue={brand.social_handles?.[k] ?? ""} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
              </label>
            ))}
          </div>
        </section>

        <section>
          <h2 className="font-semibold">Watermark</h2>
          <p className="mt-1 text-sm text-stone-500">Shown in the design&apos;s border band, never on top of a patient photo.</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="hidden" name="watermark_enabled" value="off" />
              <input type="checkbox" name="watermark_enabled" value="on" defaultChecked={brand.watermark_enabled} className="h-4 w-4" />
              Add a watermark
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Text</span>
              <input name="watermark_text" maxLength={60} placeholder="@yourpractice or website" defaultValue={brand.watermark_text ?? ""} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2" />
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">Position</span>
              <select name="watermark_position" defaultValue={brand.watermark_position} className="mt-1 w-full rounded-md border border-stone-300 px-2 py-2">
                <option value="bottom_border">Bottom border</option>
                <option value="top_border">Top border</option>
              </select>
            </label>
          </div>
        </section>

        <label className="flex items-start gap-3 rounded-lg border border-stone-200 bg-white p-4 text-sm">
          <input type="hidden" name="enforce_brand_theme_by_default" value="off" />
          <input
            type="checkbox"
            name="enforce_brand_theme_by_default"
            value="on"
            defaultChecked={brand.enforce_brand_theme_by_default}
            className="mt-1"
          />
          <span>
            <span className="font-medium">Apply this brand to every new asset by default</span>
            <span className="block text-stone-600">
              Team members can still switch on “Override theme for this asset” for a one-off design.
            </span>
          </span>
        </label>

        {canEdit && (
          <div className="flex items-center gap-3">
            <button name="intent" value="approve" className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">
              Save and approve
            </button>
            <button name="intent" value="draft" className="rounded-md border border-stone-300 px-4 py-2 text-sm">
              Save draft
            </button>
            {state.message && (
              <p role="status" className={`text-sm ${state.ok ? "text-green-700" : "text-red-700"}`}>
                {state.message}
              </p>
            )}
          </div>
        )}
      </fieldset>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-500">Live preview</p>
        <BrandPreview t={{ ...tokens, logoUrl, practiceName }} />
      </aside>
    </form>
  );
}
