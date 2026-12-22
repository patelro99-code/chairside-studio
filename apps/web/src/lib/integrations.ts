import "server-only";

/**
 * Single source of truth for which external services are live and which run
 * in sandbox mode. Every adapter asks here; nothing else reads raw env vars
 * to decide "live vs sandbox". Adding credentials in Vercel and redeploying
 * flips a feature to live with no code change.
 */

const has = (...keys: string[]) => keys.every((k) => Boolean(process.env[k]?.trim()));

export interface IntegrationStatus {
  key: string;
  label: string;
  live: boolean;
  required: boolean;
  envVars: string[];
  sandboxBehaviour: string;
}

export function awsConfigured(): boolean {
  return (
    has("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY") || has("AWS_ROLE_ARN") || has("AWS_PROFILE")
  );
}

export function inngestConfigured(): boolean {
  return has("INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY") || process.env.INNGEST_DEV === "1";
}

export function supabaseSecretConfigured(): boolean {
  return has("SUPABASE_SECRET_KEY");
}

export function emailConfigured(): boolean {
  return has("BREVO_API_KEY", "EMAIL_FROM");
}

export function integrationStatuses(): IntegrationStatus[] {
  return [
    {
      key: "supabase",
      label: "Supabase service key",
      live: supabaseSecretConfigured(),
      required: true,
      envVars: ["SUPABASE_SECRET_KEY"],
      sandboxBehaviour: "Admin and server features cannot run without it.",
    },
    {
      key: "bedrock",
      label: "AWS Bedrock (embeddings, AI generation, face checks)",
      live: awsConfigured(),
      required: false,
      envVars: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"],
      sandboxBehaviour: "Offline word-matching search; drafts are assembled from source sentences. Set BEDROCK_TEXT_MODEL_ID to choose the Claude model.",
    },
    {
      key: "inngest",
      label: "Inngest (background jobs)",
      live: inngestConfigured(),
      required: false,
      envVars: ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"],
      sandboxBehaviour: "Jobs run inside the request after the response is sent.",
    },
    {
      key: "brevo",
      label: "Brevo (invitation and reset emails)",
      live: emailConfigured(),
      required: false,
      envVars: ["BREVO_API_KEY", "EMAIL_FROM"],
      sandboxBehaviour: "One-time sign-in links are shown to the inviter to share privately.",
    },
    {
      key: "vault",
      label: "Clinical Vault master key",
      live: has("VAULT_MASTER_KEY"),
      required: false,
      envVars: ["VAULT_MASTER_KEY"],
      sandboxBehaviour: "Vault works with a derived sandbox key; practices are told not to store real patient photos.",
    },
    ...(
      [
        ["dropbox", "Dropbox import", "DROPBOX_CLIENT_ID", "DROPBOX_CLIENT_SECRET"],
        ["google_drive", "Google Drive import", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
        ["onedrive", "OneDrive import", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
      ] as const
    ).map(([key, label, id, secret]) => ({
      key,
      label,
      live: has(id, secret),
      required: false,
      envVars: [id, secret],
      sandboxBehaviour: "Connect opens a library of synthetic sample photos.",
    })),
    {
      key: "ayrshare",
      label: "Ayrshare (social scheduling + engagement)",
      live: has("AYRSHARE_API_KEY"),
      required: false,
      envVars: ["AYRSHARE_API_KEY", "AYRSHARE_PRIVATE_KEY", "AYRSHARE_DOMAIN", "AYRSHARE_WEBHOOK_SECRET"],
      sandboxBehaviour: "Posts are queued and marked published (simulated) at their time; no engagement numbers are invented.",
    },
    {
      key: "stripe",
      label: "Stripe subscription (test mode only)",
      live: has("STRIPE_SECRET_KEY", "STRIPE_PRICE_ID"),
      required: false,
      envVars: ["STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "STRIPE_WEBHOOK_SECRET"],
      sandboxBehaviour: "Nobody can subscribe. Arc's owner alone can simulate a payment to test the flow; nothing is charged. A live key is ignored.",
    },
    {
      key: "stripe_pro",
      label: "Stripe Studio Pro price",
      live: has("STRIPE_PRO_PRICE_ID", "STUDIO_PRO_PRICE_LABEL"),
      required: false,
      envVars: ["STRIPE_PRO_PRICE_ID", "STUDIO_PRO_PRICE_LABEL"],
      sandboxBehaviour: "Studio Pro isn't offered at checkout; you can still grant it per practice from Super-Admin.",
    },
    {
      key: "canva",
      label: "Canva Connect (Studio Pro editing)",
      live: has("CANVA_CLIENT_ID", "CANVA_CLIENT_SECRET"),
      required: false,
      envVars: ["CANVA_CLIENT_ID", "CANVA_CLIENT_SECRET"],
      sandboxBehaviour: "The built-in Studio editor handles edits; the Canva button shows as coming soon.",
    },
    {
      key: "link_salt",
      label: "Short-link visitor counting (secret salt)",
      live: (process.env.LINK_HASH_SALT?.trim().length ?? 0) >= 16,
      required: false,
      envVars: ["LINK_HASH_SALT"],
      sandboxBehaviour: "Links and QR codes still redirect, but unique visitors are not counted.",
    },
    {
      key: "pexels",
      label: "Arc photo library (Pexels, free licence)",
      live: has("PEXELS_API_KEY"),
      required: false,
      envVars: ["PEXELS_API_KEY"],
      sandboxBehaviour: "Generic adverts without practice photos come out as text-only designs.",
    },
    {
      key: "ai_images",
      label: "AI images and photo edits (Vercel AI Gateway, Studio Pro)",
      live: process.env.AI_IMAGES_ENABLED === "1",
      required: false,
      envVars: ["AI_IMAGES_ENABLED", "AI_GATEWAY_API_KEY", "AI_IMAGE_MODEL", "AI_EDIT_MODEL"],
      sandboxBehaviour: "AI photo tools show as not switched on. Set AI_IMAGES_ENABLED=1 (charged per image on the Vercel bill).",
    },
    {
      key: "runway",
      label: "Runway (photo to video, Studio Pro)",
      live: has("RUNWAYML_API_SECRET"),
      required: false,
      envVars: ["RUNWAYML_API_SECRET", "RUNWAY_MODEL"],
      sandboxBehaviour: "Animate shows as not switched on.",
    },
    {
      key: "elevenlabs",
      label: "ElevenLabs (voiceovers, Studio Pro)",
      live: has("ELEVENLABS_API_KEY"),
      required: false,
      envVars: ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "ELEVENLABS_MODEL_ID"],
      sandboxBehaviour: "Voiceovers show as not switched on; music from the practice's own files still works.",
    },
    {
      key: "adobe_express",
      label: "Adobe Express Embed (Studio Pro editing)",
      live: has("NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID"),
      required: false,
      envVars: ["NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID"],
      sandboxBehaviour: "The built-in Studio editor handles edits; the Adobe Express button shows as coming soon.",
    },
  ];
}
