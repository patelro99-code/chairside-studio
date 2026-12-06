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
