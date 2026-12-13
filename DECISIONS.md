# Architecture decisions

Short log of choices made while building. Newest last.

## Sprint 1
- **One Supabase project per region cell.** UK cell = `chairside-dev` (eu-west-2). Control-plane tables (kb, billing) share it until Phase 3.
- **Restricted schemas** `kb`, `billing`, `audit`, `private` hold no grants for `anon`/`authenticated`. They are exposed to PostgREST only so server code (service role) can reach them. Hosted: set via `alter role authenticator set pgrst.db_schemas`.
- **Billing state changes only through `billing.transition()`**; the service role cannot write `state` directly. Only `stripe_webhook` may mark a practice paid.
- **Audit log stores what changed, never row contents**, hash-chained, append-only for every role.
- **Embeddings:** Amazon Titan Text Embeddings V2 (1024-d) in eu-west-2; `dev-hash` lexical embedder as an offline fallback.
- **Next.js 16 `proxy.ts`** (renamed middleware) refreshes sessions; authorisation is enforced in layouts and every server action.
- **Vercel functions pinned to `lhr1`** (London) via `apps/web/vercel.json`.

## Sprint 2 — onboarding, brand extraction, Brand Kit

- **Invite-only, server-written invitations.** `practice_invitations` has no INSERT/UPDATE policy for practice users; server actions write it with the service key after checking role. Invitees accept via `accept_my_invitations()` (SECURITY DEFINER, matches on the signed-in user's verified email). Public sign-up stays disabled.
- **Sandbox email.** Without `BREVO_API_KEY` + `EMAIL_FROM`, the one-time Supabase link (`generateLink`) is shown to the inviter to share privately. Adding the keys switches to emailed links with no code change.
- **Brand import is suggestion, not truth.** The website extractor writes `source='extracted'` and clears `approved_at`; nothing is used for generation until a human approves. Any logo change also clears approval.
- **SSRF guard on website import.** URL normalisation, DNS resolution checked against private/loopback/link-local ranges on every redirect hop, max 3 redirects, 1.5 MB and 8 s limits. Known limitation: DNS rebinding between check and connect (TOCTOU); acceptable for an invite-only pilot, revisit by pinning the resolved IP in the socket when opening to the public.
- **Logo palette via sharp** (quantised pixels, near-white/near-black filtered) blended with CSS colours; confidence score reported to the user.
- **Fonts**: Google Fonts names with derived web and print fallbacks (serif vs sans). Previews load Google Fonts CSS — public resource, no personal data sent.
- **Logos upload direct from browser to `brand-assets/{practice_id}/…`** under Storage RLS; a server action validates the path shape before recording it.

## Sprint 3 — clinical media, connectors, Clinical Vault

- **One ingestion path** (`lib/media/process.ts`) for uploads and every cloud source. Bytes are re-encoded by sharp before anything is stored: EXIF (incl. GPS, camera serial), XMP, IPTC dropped; orientation baked in; long edge capped at 4096 px. Camera file names are never stored (random UUID object names).
- **Raw uploads land in `clinical-inbox`** (insert-only for owners/clinicians, unreadable via API) and are deleted right after sanitising.
- **Anonymise-first.** Standard photos start `needs_review`; content tools (Sprint 4) only use `confirmed` assets. Confirmation is a SECURITY DEFINER RPC restricted to owners/clinicians and resets on every re-edit. Redactions are burned in *before* cropping. Rekognition DetectFaces (eu-west-2) assists when AWS keys exist; manual confirmation is always required.
- **Identifiable photos only in the Vault** (DB constraint). Vault = per-patient DEK → per-practice KEK → master key (`VAULT_MASTER_KEY`, outside the DB). AES-256-GCM with AAD binding each ciphertext/wrapped key to practice+patient+asset. Wrapped keys and OAuth tokens are excluded from API roles via column grants (tested).
- **Crypto-shredding** = `shred_vault_patient()` nulls the wrapped DEK (owner only), then the server deletes objects. Backups of ciphertext become unreadable.
- **Sandbox vault key** derived via HKDF from the service secret, recorded as `mk_source='sandbox'` and flagged in the UI. Re-wrapping existing practice KEKs under a real master key is a one-off script when `VAULT_MASTER_KEY` is added (KEKs are random, so no data re-encryption is needed). Changing `VAULT_MASTER_KEY` later without re-wrapping makes the vault unreadable: treat it as permanent.
- **Connectors**: Dropbox, Google Drive (`drive.readonly`, a Google "restricted" scope needing verification before public launch; consider Google Picker + `drive.file`), OneDrive (Graph `Files.Read`, photos folder). State cookie scoped to the callback path, refresh tokens sealed with an HKDF-derived key. Without client keys, "Connect" serves synthetic sample images.
- **iCloud Photos and Adobe Lightroom** have no practice-safe library API: supported as export-to-folder → upload/import workflows (documented in-app).
- Known gap: superseded edited copies stay in storage until the asset is deleted (paths are unique per edit). Add a cleanup job in Sprint 5.

## Sprint 4 — generation engines, compliance, print, links

- **Grounded drafting only.** Every draft starts from `kb.match_chunks` results; with no matching seminar material, generation refuses rather than writing from general knowledge. Citations (document, heading, location, evidence level) are stored with each item.
- **Two engines, one contract (`ContentBody`).** Live: Claude on Amazon Bedrock (`BEDROCK_TEXT_MODEL_ID`, default EU inference profile), JSON output validated by `parseDraft`. Sandbox, or on any model error: an extractive drafter that only re-uses sentences from the sources, so it can't invent clinical claims.
- **Compliance as data.** `@chairside/content/compliance` runs deterministic region rules (UK live: GDC advertising guidance + CAP Code incl. POM ban, specialist title, superlatives, guarantees, pain claims; PT/BR/AU/NY starter modules gated by `REGION_MODULES`, default `uk`). Required disclosures (practice, NHS/private status, GDC numbers, results-vary) are added to every asset. DB constraint: an item can't be `approved` unless checks pass; approval is owner/clinician only and re-runs the checks server-side. Edits reset approval.
- **Theme-first rendering.** `resolveTheme()` applies the Brand Kit; the per-asset "Override theme" toggle changes colours, but the footer/body colours are recomputed to WCAG AA contrast so compliance copy is always legible (tested).
- **Renderers.** Social/carousel/story/video frames: one SVG layout → PNG via sharp (bundled DejaVu/Poppins/Lora fonts + fontconfig, since Vercel has no system fonts; brand Google Fonts fall back to sans/serif in server PNGs, a known limitation). Leaflets: pdf-lib, A4/A5/US Letter, 3 mm bleed + trim box, base-14 fonts chosen from the brand's *print* fallbacks. Newsletters: table-based, inline-styled HTML.
- **Video in the browser.** Reels (1080×1920) and TV loops (1920×1080) are rendered client-side from the same frames with canvas + MediaRecorder (MP4 where supported, else WebM). Avoids shipping ffmpeg to serverless; a server renderer can replace it later behind the same button.
- **First-party short links + QR.** `/l/{slug}` resolves via a SECURITY DEFINER RPC callable with the publishable key (works even without the service key). Events store channel (QR via `?q=1`), coarse device, referrer host, country header and a daily-rotating salted visitor hash — no IPs or full user agents. QR codes use the brand colour only when contrast ≥ 4.5:1, error correction Q.
- **Photos in content** must be `confirmed` anonymised or come from the Vault with recorded consent (identifiable without consent blocks approval).

## Sprint 5 — scheduling, analytics, Day-30 value summary, paywall

- **Ayrshare as the social connector** (one Business profile per practice, profile key sealed with the app key). Ayrshare holds the schedule (`scheduleDate`); we confirm status by API (Inngest cron every 5 min, webhook nudge, and on page view). Webhook payloads are treated only as a prompt to re-check, authenticated with a URL token.
- **Only approved content can be scheduled** (DB trigger + server check). Rendered PNGs go to the private `published-media` bucket and are handed to the publisher as 7-day signed URLs.
- **Reels/videos are not auto-scheduled yet**: they are rendered in the browser, so for now practices download and upload them in their social app. A server renderer would let them join the queue.
- **Sandbox scheduling** marks posts "published (simulated)" at their time. **No engagement numbers are ever invented**: engagement panels stay empty until Ayrshare is live.
- **Analytics** are first-party: QR vs link, uniques (daily salted hash), device, referrer, top links; bots excluded.
- **Day-30 value summary** is computed from counts in the database; "hours saved" is the only estimate and its per-format assumptions are printed beside it.
- **Paywall** = the existing billing state machine. The founder switches `pilot_active → conversion_required` (force allowed before day 30). Practices see no pricing until then (`workspace_flags.show_billing`). Lockout is enforced twice: the layout swaps pages for a paywall screen, and `requirePracticeRole()` refuses every write while `access ≠ full` (billing actions excepted).
- **Stripe without an SDK**: Checkout + Customer Portal via REST; webhook signature verified on the raw body (5-min tolerance), idempotent on `billing.stripe_events`, and the only actor that can set `paid_active`/`past_due`. Sandbox: an owner-only, clearly labelled "simulate subscription" button records a `stripe_webhook` transition noted `SANDBOX`; it is disabled the moment Stripe keys exist.

## Sprint 6 — public showcase, single-command studio, autonomous photos & evidence

- **Routes.** `/` is a public, indexable showcase (only page allowed in search); `/login` signs in and returns users to where they were going (`next`, same-site only); `/studio` is the practice portal; Super-Admins land on `/admin`. A pure `routeAccess()` policy (unit-tested) lets the proxy bounce signed-out visitors from `/studio`, `/app`, `/admin`, `/account`, `/portal` before any page renders; role checks remain in every layout and action. `/sign-in` and `/app` are aliases kept for old links.
- **Stealth pilot.** No pricing anywhere public or in-app during the pilot. The homepage CTA is "Invite-only clinical pilot" with a request form that writes through an anon-callable SECURITY DEFINER RPC (validated, clamped, de-duplicated per email per day, honeypot); the list is only visible to the service role / Super-Admin console.
- **Single-command orchestrator.** `parseCommand()` is deterministic (formats, counts, A4/A5/Letter, aesthetics, "my latest photos", text-only, audience, Mon/Wed/Fri at 6pm, QR) so it works identically in sandbox and live; Bedrock only writes copy. Each command is stored (`studio_commands`) with its plan and produced items, shown as one gallery group.
- **Photos in commands.** Default selection uses only *confirmed* anonymised photos, matched by treatment tag. Photos dropped on the command bar are cleaned (EXIF) like any upload and may be drafted with, but approval is blocked until a clinician taps "Yes, anonymous" — the one-tap consent/anonymise prompt. Faces from Rekognition are surfaced the same way.
- **Three actions per asset.** Approve & Schedule (owner/clinician; uses the planned slot from the command, else the next open UK slot), Download, Tweak. `parseTweak()` maps plain requests to aesthetic, accent colour, photo swap/removal, shorter copy, exact headline/CTA, else a fresh variation. Every tweak re-runs compliance and resets approval.
- **Silent compliance.** Checks run on every draft and tweak; the UI only shows "Needs a check" and, for the common setup gaps (GDC numbers, NHS status), a one-time fix link instead of a findings list.
- **Design engine.** Four aesthetics (Modern Editorial, Vibrant Clinic, Warm Family, Luxury Minimalist) derived from the Brand Kit with harmonised tints, gradients, geometric frames, icons, before/after splits and QR panels; body/heading/footer colours are contrast-checked so disclosures stay legible on any brand palette.
- **Two-tier evidence.** Tier 1 = private seminar KB (similarity threshold); Tier 2 = Bedrock writing to mainstream UK guidance, or the curated compliance-tested library in sandbox. Practices never see source titles, and `scrubInternalRefs()` removes any sentence mentioning UCL/Eastman/seminar/lectures from generated copy (tested).
- **Autonomous photo sync.** Watch-folder sync (Inngest every 5 min + "Sync now") now auto-detects the likely clinical folder (`suggestWatchFolders`), and auto-tags imports by treatment from the file name without storing the name. Only the authorised folder is ever listed (tested per provider).
- **Autopilot.** Per-photo packs (earlier attempt) plus a weekly goodwill pack (Mondays 07:15 UK) from seasonal topics and recent photos. Default is one-tap approval; "full" autopilot approves/schedules only items whose photos are confirmed and whose compliance passes.

## Sprint 7: Redesign + Studio Pro editors

- **One design system.** Tokens in `globals.css` (`ink`, `surface`, `line`, `accent`), DM Sans bundled locally (OFL, no runtime font fetch), shared primitives in `components/ui.tsx`. Older settings pages render inside `AppShell legacy`, which softens their controls through a `.legacy` class rather than rewriting each page.
- **One shell, few buttons.** `AppShell` puts the logo, Settings and account menu in the header and nothing else. Every secondary destination (Brand Kit, Photos, Schedule, Analytics, Team, Billing) lives inside the Settings sheet.
- **Cards have one primary action.** "Approve & schedule" (or "Download" once approved); everything else sits under "⋯". Clicking the image opens the editor.
- **Built-in editor for every plan.** Text, style, accent colour and photo on/off. Saving re-runs compliance and resets approval. The disclosure line is rendered by Chairside and can't be removed from here.
- **Studio Pro = an entitlement flag, not a price in the app.** `billing.practice_billing.plan` (`studio | studio_pro`); `workspace_flags()` exposes `pro: boolean` only. Founder grants Pro from Super-Admin during the pilot. At conversion the Pro option appears only if `STRIPE_PRO_PRICE_ID` and `STUDIO_PRO_PRICE_LABEL` are both set; the label comes from env and is never hard-coded.
- **Canva via Connect API** (OAuth + PKCE, tokens sealed per practice+user). Round trip: render PNG → asset upload → new design → user edits in Canva → "Bring back" exports PNG pages into `published-media/{practice}/edited/{item}/`.
- **Adobe Express via the Embed SDK** in the browser; "Save to Chairside" posts data URLs to a server action that accepts only real PNG/JPEG (magic-byte check), ≤10 pages.
- **External edits are a compliance risk, so:** importing resets approval and sets `edited_disclosure_confirmed=false`; approval asks a clinician to confirm the GDC/NHS line is still visible. "Revert to the Chairside design" clears the edit. Downloads and social scheduling use the edited pages when present.
- **Sandbox:** without Canva/Adobe keys the buttons show "soon" for Pro practices and the built-in editor does the job.

## Sprint 8 · Phase 1: cloud pipeline foundations

- **One source of truth for sync.** `folder_mappings` replaces `practice_watch_folders` (kept read-only for history; existing rows backfilled). The sync engine, the practice "Find photo folder" flow and the Settings drawer all read/write mappings. A practice can now have several mapped folders.
- **Practice-owned by default.** A practice's cloud account is a `cloud_connections` row (`owner_kind = practice`); pre-Sprint-8 tokens stay in `media_connections` via `legacy_media_connection_id`. The DB refuses to let a practice-owned account feed any other practice. Founder-owned accounts (`owner_kind = founder`) can feed any practice and are connected from Master Console → Storage.
- **Founder OAuth reuses the existing callback** (`/api/connectors/{provider}/callback`, state purpose `founder`), so no new redirect URIs need registering with Dropbox / Google / Microsoft.
- **Idempotent ingestion.** One `ingestion_jobs` row per `(practice, sha256(provider:file id))`; webhook and poll can both see a file and it is processed once. File names are never stored. Steps are forward-only (`new → cleaned → classified → paired → done`, any open step → `failed`, `failed → new` to retry, counting attempts).
- **Consent gate in the database.** `clinical_cases.consent_status` is always derived by trigger: recorded only from a vault patient with consent, or an attestation by an owner/clinician of that practice. Unclassified cases count as clinical. A clinical case cannot reach `ready/generating/generated` without it.
- **Clinician approval in the database.** A kit inherits `is_clinical` from its case; clinical kits can only be approved by an owner/clinician of the practice (`approved_via = clinician`). Autopilot can approve non-clinical kits only. Sending a kit back for review clears the approval.
- **Clinical photo lock.** Photos used as before/after are locked by trigger; locked photos accept only crop / rotate / mirror / redaction recipes, never retouching, and the lock can't be removed.
- **Weekly cap** lives in `practice_pipeline_settings` (founder-only writes, default 5); `case_quota()` counts kits from Monday 00:00 London.
- **Watermark** positions are border-only by schema (`bottom_border | top_border`).

## Sprint 8 · Phase 2: push, job queue, quota, live feed

- **Listing and processing are separate.** `syncMapping` only lists a folder and creates one idempotent job per file (`unique (practice, sha256(provider:file id))`, upsert with ignore-duplicates), so a webhook and a poll seeing the same file produce one job. `processJob` moves one job forward and resumes from whatever step it reached; a failed job is claimed with a conditional update so two workers can't retry it at once.
- **Retries are ours, not the queue's.** Backoff 1 → 5 → 30 min, stored as `next_attempt_at`; the 5-minute poll sweeps due retries. Inngest functions run with `retries: 0` for jobs so they don't stack retries on top. Manual retry from the feed allowed up to 20 attempts (DB cap).
- **File names are read once, never stored.** Listing derives `hint_category`, `hint_tags`, `media_type` and `capture_source` (mobile/DSLR from camera naming conventions anywhere in the name), then discards the name. The provider file id is kept server-only so a retry can re-download. The feed shows `#ab12cd34` short refs.
- **Videos are recognised and parked** (`deferred_reason = video_pipeline`) until the video pipeline (Phase 3); photos get `enhancement_status = queued` as the hook for AI polish. Paused practices queue but don't process.
- **Push is an accelerator, polling is the guarantee.** Dropbox: app webhook, HMAC-signed with the app secret, routed by sha256 of the Dropbox account id. Google Drive: per-account `changes.watch` channel, 6-day lifetime, token = HMAC(server secret, channel id). OneDrive: Graph subscription on the drive root, 2-day lifetime, clientState = HMAC(server secret, our channel id). Channels are renewed when within 36 h of expiry (Graph extends in place; Google re-opens and stops the old one). Any push failure leaves the account on 5-minute polling with `push_status = error`.
- **Webhook secret** is `CLOUD_WEBHOOK_SECRET` if set, otherwise derived from `VAULT_MASTER_KEY` (HMAC), so it works with zero extra setup.
- **Bursts collapse.** Inngest debounces notifications per connection (15 s). Without Inngest, jobs run in-process after the response, and a daily Vercel cron (`/api/cron/cloud`, `CRON_SECRET`) polls, retries and renews as a safety net.

## Sprint 8 · Phase 3: classification, pairing, consent, watermark, polish, video

- **Baseline rule.** The metadata-stripped copy in the private store is the preserved baseline. Only two facts are read from EXIF before stripping (capture time for pairing, camera make for presets); nothing else is ever read out. Every polish/video output is a separate derivative.
- **Classification = vision + name + folder, conservative.** Claude on Bedrock (EU) sees a 768 px copy of the scrubbed photo and returns JSON (validated). Name and folder signals are computed at listing and the file name discarded. Agreement boosts confidence; two confident signals that disagree → `unclassified`; below 0.6 → `unclassified`, which the DB treats as clinical. Names can never declassify a photo in a clinical folder. No AWS → name/folder only.
- **Grouping/pairing.** Same folder + same case number ("Case 12" → `case-12`, digits only) = one case; otherwise same folder + type within a 30-minute arrival window. Explicit before/after labels win; otherwise split at the largest capture-time gap only if the case spans ≥ 14 days. A photo once used as before/after stays in the pair (and locked). Team/lifestyle photos are never paired or locked.
- **Consent gate in the app as well as the DB.** Complete clinical cases move to `needs_consent`; drafting (autopilot now, kits in Phase 4) checks `caseGate()` first and resumes only when a clinician confirms via `attest_case_consent` (runs as the clinician, so the DB records who). Non-clinical content is never held.
- **Polish is deterministic and global, not generative.** Grey-world white balance (±12% per channel), one exposure gain (±15% mobile / ±25% DSLR), centred crop, optional mount. No local edits, smoothing, whitening or generated pixels. Locked before/after photos get framing only: no tonal change at all, so a before and an after can never be corrected differently. The DB refuses tone-corrected derivatives of locked photos and retires older ones when a photo becomes locked or its crop/redaction changes. Identifiable (vault) photos are never polished.
- **Watermark** sits in the bottom footer band (beside the compliance line, which keeps its space) or a top band above the photo; the renderer throws if the box would intersect the photo, and tests assert it for every format × aesthetic × before/after.
- **Video** (strip metadata, remove audio, 1080×1920 cut, poster) needs an ffmpeg binary supplied by the deployment via `FFMPEG_PATH`. Bundling a downloaded ffmpeg binary into the app was declined by the session's safety checks, so videos stay parked (`deferred_reason = video_pipeline`) until it's configured, then resume automatically.
