import "server-only";
import { libraryDraft, qrSvg, renderDesignSvg, renderNewsletterHtml, resolveTheme, type Aesthetic, type BrandTokens } from "@chairside/content";

/**
 * Real outputs of the design engine for the public homepage, using a demo
 * brand and illustrated (non-patient) imagery. Rendered once per deploy.
 */

const DEMO_PRACTICE = "Harbour Smile Studio";
/** From the range Ofcom keeps for made-up numbers. */
const DEMO_PHONE = "01632 960 112";
const DISCLOSURE = "Harbour Smile Studio · NHS & private · Dr A Example GDC 000000 · Individual results vary";

const brand = (primary: string, accent: string, secondary: string, preset: string): BrandTokens => ({
  color_primary: primary,
  color_secondary: secondary,
  color_accent: accent,
  color_surface: "#FBFAF7",
  color_text: "#1B2430",
  heading_font: "Poppins",
  body_font: "Poppins",
  style_preset: preset,
});

const dataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** Illustrated smile (not a patient photo). `variant` shades the "before" state. */
function smileIllustration(variant: "before" | "after", hue = "#F6C9B5"): string {
  const tooth = variant === "after" ? "#FFFFFF" : "#F3E6C8";
  const teeth = Array.from({ length: 8 }, (_, i) => {
    const x = 70 + i * 82;
    const chipped = variant === "before" && (i === 3 || i === 5);
    const gap = variant === "before" && i === 4 ? 10 : 0;
    return `<rect x="${x + gap}" y="${chipped ? 312 : 300}" width="72" height="${chipped ? 128 : 140}" rx="28" fill="${tooth}" stroke="#E8DCC7" stroke-width="3"/>`;
  }).join("");
  return dataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="700" viewBox="0 0 800 700">
      <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hue}"/><stop offset="1" stop-color="#E7A28C"/></linearGradient></defs>
      <rect width="800" height="700" fill="url(#s)"/>
      <path d="M40 330 C 200 200, 600 200, 760 330 C 640 560, 160 560, 40 330 Z" fill="#7A2E3A"/>
      <path d="M70 300 C 220 250, 580 250, 730 300 L 730 330 C 580 290, 220 290, 70 330 Z" fill="#D66B7C"/>
      ${teeth}
      <path d="M40 330 C 200 470, 600 470, 760 330 C 640 600, 160 600, 40 330 Z" fill="#C85A6A"/>
      <text x="780" y="680" text-anchor="end" font-family="sans-serif" font-size="22" fill="#ffffff" opacity="0.8">Illustration</text>
    </svg>`,
  );
}

function shapesIllustration(a: string, b: string): string {
  return dataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="700"><rect width="800" height="700" fill="${a}"/><circle cx="600" cy="180" r="220" fill="${b}" opacity="0.6"/><circle cx="160" cy="560" r="180" fill="#fff" opacity="0.35"/>
     <path transform="translate(300 220) scale(2.2)" d="M20 10C5 10 0 30 8 50C14 66 16 92 26 92C34 92 34 70 50 70C66 70 66 92 74 92C84 92 86 66 92 50C100 30 95 10 80 10C68 10 62 18 50 18C38 18 32 10 20 10Z" fill="#fff"/></svg>`,
  );
}

let cached: Awaited<ReturnType<typeof build>> | null = null;
export async function showcase() {
  cached ??= await build();
  return cached;
}

async function build() {
  const teal = resolveTheme(brand("#0F766E", "#F59E0B", "#5EEAD4", "modern_bold"), null, false);
  const violet = resolveTheme(brand("#6D28D9", "#F472B6", "#C4B5FD", "modern_bold"), null, false);
  const warm = resolveTheme(brand("#B4533A", "#F2B880", "#F6D7C3", "warm_family"), null, false);
  const lux = resolveTheme(brand("#1E3A5F", "#C9A66B", "#9FB3C8", "luxury_aesthetic"), null, false);
  const opts = (theme: typeof teal, aesthetic: Aesthetic) => ({ theme, aesthetic, practiceName: DEMO_PRACTICE, disclosure: DISCLOSURE });

  const bonding = libraryDraft({ format: "carousel", category: "bonding", practiceName: DEMO_PRACTICE, phone: DEMO_PHONE, seed: "home-1" });
  const carousel = [
    renderDesignSvg({ heading: "A brighter, more even smile", body: "Composite bonding repairs chips and small gaps with tooth-coloured material, usually with little or no drilling." }, {
      ...opts(violet, "vibrant_clinic"),
      format: "carousel",
      kicker: "Smile makeover",
      imageHref: smileIllustration("before"),
      afterImageHref: smileIllustration("after"),
      index: 0,
      total: 3,
    }),
    renderDesignSvg(bonding.frames[1] ?? { heading: "Good to know", body: bonding.hook }, { ...opts(violet, "vibrant_clinic"), format: "carousel", index: 1, total: 3 }),
    renderDesignSvg({ heading: "Is bonding right for you?", body: "Call us and we'll talk through every option, including whitening first." }, { ...opts(violet, "vibrant_clinic"), format: "carousel", index: 2, total: 3 }),
  ].map(dataUri);

  // The homepage Reel: patient-led copy, 9:16 so nothing is letterboxed.
  const reelOpts = { ...opts(lux, "luxury_minimalist"), format: "story" as const };
  const reel = [
    renderDesignSvg({ heading: "Hiding your smile in photos?", body: "Small chips and gaps can often be softened in a single visit." }, { ...reelOpts, kicker: "Composite bonding", imageHref: smileIllustration("before", "#E9D5C3") }),
    renderDesignSvg({ heading: "What's involved", body: "Tooth-coloured material is shaped onto your teeth, usually with little or no drilling." }, { ...reelOpts, imageHref: smileIllustration("after", "#E9D5C3"), index: 1, total: 3 }),
    renderDesignSvg({ heading: "Is it right for you?", body: "Bonding can chip or stain over time and needs upkeep. We'll talk through every option, including whitening first." }, { ...reelOpts, index: 2, total: 3 }),
  ].map(dataUri);

  const story = dataUri(
    renderDesignSvg({ heading: "Bleeding gums? Don't ignore them.", body: "Bleeding when you brush can be an early sign of gum inflammation. Clean between your teeth daily and book a hygiene visit." }, {
      ...opts(teal, "vibrant_clinic"),
      format: "story",
      kicker: "Gum health",
      imageHref: shapesIllustration("#14B8A6", "#FDE68A"),
    }),
  );

  const qr = await qrSvg("https://chairside-studio-five.vercel.app", lux.color_primary);
  const tv = dataUri(
    renderDesignSvg({ heading: "Life with a dental implant", body: "Healing usually takes three to six months while the bone bonds to the implant." }, {
      ...opts(lux, "luxury_minimalist"),
      format: "tv_video",
      kicker: "Dental implants",
      imageHref: smileIllustration("after", "#E9D5C3"),
      qrSvgInner: qr,
    }),
  );

  const warmPost = dataUri(
    renderDesignSvg({ heading: "Small habits, healthy teeth", body: "Spit, don't rinse, after brushing so the fluoride keeps working." }, {
      ...opts(warm, "warm_family"),
      format: "social_post",
      kicker: "Family tips",
    }),
  );

  const news = libraryDraft({ format: "newsletter", category: "whitening", practiceName: DEMO_PRACTICE, phone: DEMO_PHONE, seed: "home-news" });
  const newsletter = renderNewsletterHtml({ ...news, title: "Thinking about whitening this spring?" }, teal, { practiceName: DEMO_PRACTICE, disclosure: DISCLOSURE, link: "https://chairside-studio-five.vercel.app" });
  const leaflet = libraryDraft({ format: "leaflet", category: "implants", practiceName: DEMO_PRACTICE, phone: DEMO_PHONE, seed: "home-leaflet" });

  return { carousel, reel, smile: smileIllustration("after", "#E9D5C3"), story, tv, warmPost, newsletter, leaflet, qr, practice: DEMO_PRACTICE, disclosure: DISCLOSURE, leafletTheme: lux };
}
