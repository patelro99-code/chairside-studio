# Chairside Studio — Master Setup Checklist

Live app: https://chairside-studio-five.vercel.app (Vercel project `chairside-studio`, region lhr1)
Database: Supabase `chairside-dev` (eu-west-2). Everything below runs in sandbox mode until its keys are added.
Add variables in Vercel → Project → Settings → Environment Variables (Production + Preview), then redeploy.

## 1. Required now for the UK pilot

| Variable | Where to get it |
|---|---|
| `SUPABASE_SECRET_KEY` | Supabase → chairside-dev → Project Settings → API Keys → Secret key (`sb_secret_…`). Admin, invites, uploads and generation need it. |
| `VAULT_MASTER_KEY` | Run `openssl rand -hex 32`. Store a copy in your password manager. **Never change it** once practices use the Vault. |
| `LINK_HASH_SALT` | Run `openssl rand -hex 32`. Used to count unique QR scans without storing IPs. |
| `APP_URL` | `https://chairside-studio-five.vercel.app` (or your custom domain later). Used in invite links and OAuth callbacks. |

Then:
- Vercel → Settings → Deployment Protection → set Vercel Authentication to **Only Preview Deployments** (or off), otherwise practices and QR scanners hit a Vercel login.
- Supabase → Authentication → URL Configuration: Site URL = `APP_URL`; add redirect `https://chairside-studio-five.vercel.app/auth/confirm`.

Already set: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `AWS_REGION=eu-west-2`.

## 2. Optional — add when ready

| Feature | Variables | Sandbox behaviour until then |
|---|---|---|
| AI drafting, embeddings, face check (AWS Bedrock + Rekognition, eu-west-2) | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, optional `BEDROCK_TEXT_MODEL_ID` | Extractive drafts from source sentences; offline search; manual anonymisation only |
| Background jobs (Inngest) | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Jobs run after the response; due posts confirmed when Schedule is opened |
| Email (Brevo) | `BREVO_API_KEY`, `EMAIL_FROM` (verified sender) | Invite/reset links shown to the inviter to send privately |
| Dropbox import | `DROPBOX_CLIENT_ID`, `DROPBOX_CLIENT_SECRET` | Synthetic sample photos |
| Google Drive import | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Synthetic sample photos |
| OneDrive import | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Synthetic sample photos |
| Social scheduling (Ayrshare Business) | `AYRSHARE_API_KEY`, `AYRSHARE_PRIVATE_KEY`, `AYRSHARE_DOMAIN`, `AYRSHARE_WEBHOOK_SECRET` | Posts marked "published (simulated)"; no engagement figures |
| Subscriptions (Stripe) | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (test-mode monthly price that matches Master Console → Prices & notices), `STRIPE_WEBHOOK_SECRET`, optional `STRIPE_AUTOMATIC_TAX=1` | Nobody can subscribe; nothing charged. Only test keys (`sk_test_…`) work; a live key is ignored |
| Other regions | `REGION_MODULES` (e.g. `uk,eu`) | UK only |

Later (needs Supabase Pro): turn on leaked-password protection. Deferred for the pilot; the app already requires 12+ character passwords.

Short links and QR codes are first-party and already live (no Bitly needed).

## 3. Redirect URIs and webhook URLs

| Service | Value |
|---|---|
| Inngest app URL (sync) | `https://chairside-studio-five.vercel.app/api/inngest` |
| Dropbox redirect URI | `https://chairside-studio-five.vercel.app/api/connectors/dropbox/callback` |
| Google OAuth redirect URI | `https://chairside-studio-five.vercel.app/api/connectors/google_drive/callback` (scope `drive.readonly`; needs Google verification before public launch) |
| Microsoft (Entra) redirect URI | `https://chairside-studio-five.vercel.app/api/connectors/onedrive/callback` (Web platform; delegated `Files.Read`, `User.Read`, `offline_access`) |
| Ayrshare webhook | `https://chairside-studio-five.vercel.app/api/webhooks/ayrshare?token=<AYRSHARE_WEBHOOK_SECRET>` |
| Stripe webhook | `https://chairside-studio-five.vercel.app/api/webhooks/stripe` — events: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted` |
| Supabase auth redirect | `https://chairside-studio-five.vercel.app/auth/confirm` |

## 4. Status

All five sprints deployed. 124 automated tests: database/RLS 60, content & compliance 25, media & encryption 17, brand extraction 13, RAG 9. Architecture choices and known limitations: see `DECISIONS.md`.

## Studio Pro editors (optional, Sprint 7)

All optional. Until set, the built-in editor covers editing and Pro is grantable from Super-Admin → practice.

| Variable | Where to get it |
|---|---|
| `CANVA_CLIENT_ID`, `CANVA_CLIENT_SECRET` | canva.com/developers → create an integration (Connect API). Scopes: asset:read, asset:write, design:content:read, design:content:write, design:meta:read. Redirect URL: `https://chairside-studio-five.vercel.app/api/editors/canva/callback` |
| `NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID` | developer.adobe.com/console → new project → Adobe Express Embed SDK. Add `chairside-studio-five.vercel.app` as an allowed domain. |
| `STRIPE_PRO_PRICE_ID` | Stripe → Products → Studio Pro → recurring price ID |
| `STUDIO_PRO_PRICE_LABEL` | The wording shown at conversion only, e.g. "£X per month" |

Redeploy after adding them.


## Cloud ingestion (Sprint 8)

Everything works without these (sandbox / manual Force Sync); each one makes it more automatic.

| Variable / setting | Why |
|---|---|
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Runs the 5-minute fallback poll, hourly channel renewal and the per-file queue. Without them, a daily cron and Force Sync cover it. |
| `CRON_SECRET` | Any long random string. Authorises the daily safety-net cron at `/api/cron/cloud`. |
| `CLOUD_WEBHOOK_SECRET` (optional) | Signs Google/OneDrive channel tokens. If unset, derived from `VAULT_MASTER_KEY`. Changing it invalidates open channels (they re-open within the hour). |
| Dropbox App Console → Webhooks | Add `https://chairside-studio-five.vercel.app/api/webhooks/cloud/dropbox`. Dropbox verifies it with a challenge. |
| Google Drive | Nothing to configure: channels are opened automatically at `/api/webhooks/cloud/google` once a folder is mapped. |
| OneDrive (Microsoft Graph) | Nothing to configure: subscriptions are created automatically at `/api/webhooks/cloud/onedrive`. |


## Classification, polish and video (Sprint 8 · Phase 3)

| Variable | Why |
|---|---|
| AWS credentials (already listed above) | Turns on image recognition for case classification. Without them, file/folder names decide (more cases land as "unclassified", which is treated as clinical). |
| `BEDROCK_VISION_MODEL_ID` (optional) | Model for classification; defaults to the text model. Must accept images. |
| `VISION_CLASSIFICATION=off` (optional) | Disable image recognition even when AWS is configured. |
| `FFMPEG_PATH` | Absolute path to an ffmpeg binary in the runtime. Needed for video. Not available on Vercel by default; until set, videos wait. |

Watermark: Brand Kit → Watermark (text + top/bottom border).
