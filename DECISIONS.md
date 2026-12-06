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
