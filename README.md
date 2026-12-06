# Chairside Studio — Sprint 1

UK cell, Phase 1 MVP foundations:

- **Database & security** — multi-tenant schema with Row-Level Security, roles (Super-Admin, Practice Owner, Clinician, Marketing Staff), hash-chained append-only audit log, `practice_brand_profiles`, the silent pilot → £100/month billing state machine, and the private knowledge-base tables.
- **Knowledge base** — Super-Admin-only upload page and ingestion pipeline for PDF, PPTX (incl. speaker notes), DOCX, TXT and MD: extract → chunk → embed → pgvector. Practices can never list, read, search or download it.
- **Verification** — 37 automated tests that need no Docker, plus scripts that check isolation against your real local Supabase.

## What's in the box

```text
chairside-studio/
├─ apps/web/                         Next.js 16 app
│  ├─ src/proxy.ts                   session refresh (Next 16 "proxy", formerly middleware)
│  ├─ src/lib/auth.ts                requireSuperAdmin() guard for pages and actions
│  ├─ src/lib/supabase/              user client (RLS), admin client (server-only), browser client
│  ├─ src/lib/kb/pipeline.ts         download → hash check → extract → chunk → embed → search
│  ├─ src/inngest/                   background ingestion job
│  ├─ src/app/login/                 sign-in
│  ├─ src/app/admin/                 Super-Admin: practices overview, knowledge base, test retrieval
│  ├─ src/app/api/inngest/route.ts   job endpoint
│  └─ scripts/                       seed + verification scripts
├─ packages/rag/                     extraction, chunking, embeddings (Bedrock Titan V2 or dev-hash)
├─ packages/db-tests/                runs every migration in in-memory Postgres + pgvector and tests RLS
└─ supabase/
   ├─ config.jsonc                   local Supabase config (sign-ups off; kb/billing/audit exposed to server only)
   └─ migrations/                    7 migrations, applied in order
```

### Migrations

| File | What it does |
| --- | --- |
| `…0100_extensions_and_schemas` | pgvector; `private`, `kb`, `billing`, `audit` schemas locked to service_role |
| `…0200_audit_log` | append-only `audit.log`, SHA-256 hash chain, `audit.verify_chain()` |
| `…0300_tenancy_rbac` | practices, profiles, memberships, platform admins, RLS, last-owner and fixed-region rules |
| `…0400_brand_profiles` | `practice_brand_profiles` (logos, palette, fonts, style, tone, `enforce_brand_theme_by_default = true`) |
| `…0500_billing_state_machine` | silent pilot → conversion → paid states, allowed transitions, `public.workspace_flags()` |
| `…0600_knowledge_base` | `kb.documents`, `kb.chunks` (vector 1024, HNSW), `kb.match_chunks()` |
| `…0700_storage_buckets` | private `kb-source` (no policies) and `brand-assets` (per-practice policies) buckets |

## Prerequisites

- Node.js 22 or 24 LTS, with pnpm via Corepack (`corepack enable`)
- Docker Desktop, running (for local Supabase)
- For real embeddings later: AWS CLI logged in, with Bedrock access in `eu-west-2`

## Verification checklist

Run from the repository root unless stated.

### 1. Install and run the offline tests (no Docker needed)

```bash
corepack enable
pnpm install
pnpm test
```

Expect **37 passing tests**: 28 database tests (RLS, roles, brand, billing, KB isolation, audit tamper detection, PDF → search end to end) and 9 ingestion tests.

### 2. Start Supabase and apply the migrations

```bash
pnpm supabase start
pnpm supabase db reset          # applies all 7 migrations to a clean local database
pnpm supabase status            # shows API URL, Publishable key, Secret key
```

### 3. Configure the app

```bash
cp apps/web/.env.example apps/web/.env.local
```

Fill in `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` from `supabase status`, plus `SEED_ADMIN_EMAIL` and a `SEED_ADMIN_PASSWORD` of 12+ characters. Leave `EMBEDDINGS_PROVIDER=dev-hash` for the first run.

### 4. Seed your Super-Admin account

```bash
pnpm --filter web seed:admin
```

Expect `✔ Super-Admin ready: <your email>`. Then delete `SEED_ADMIN_PASSWORD` from `.env.local`.

### 5. Start the app and the job runner (two terminals)

```bash
# terminal 1
pnpm --filter web dev

# terminal 2
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

### 6. Upload a test UCL PDF

```bash
pnpm --filter web make:test-pdf      # writes apps/web/test-ucl-seminar.pdf (synthetic text)
```

1. Open http://localhost:3000/login and sign in as your Super-Admin.
2. Go to **Knowledge base**, choose `apps/web/test-ucl-seminar.pdf`, title it "Test seminar – implants", topic `implants`, and press **Upload and index**.
3. Refresh: the document should move to **ready** with all chunks embedded. You can watch the job at http://localhost:8288.

```bash
pnpm --filter web verify:kb
```

Expect the top passage to come from page 1 and mention "three to six months", ending with `✔ Knowledge base is searchable.` Also try **Test retrieval** in the admin menu.

### 7. Verify tenant isolation through the real API

```bash
pnpm --filter web seed:practices     # 2 practices × (owner, clinician, marketing) test users
pnpm --filter web verify:isolation
```

Expect `19/19 checks passed`, including:

- each practice sees only its own practice, team and brand kit;
- clinicians cannot edit the brand kit; marketing staff can;
- practice users cannot create practices or make themselves Super-Admin;
- practice users get "permission denied" on every `kb`, `billing` and `audit` table, on similarity search and on source files;
- `workspace_flags` returns `show_billing: false` during the pilot;
- the audit hash chain is intact.

Also confirm the admin area is hidden: sign in as `owner.alpha@isolation.test` (password in `apps/web/.verify-users.json`) and open http://localhost:3000/admin. You should get a 404.

### 8. Switch to real embeddings (before loading real material)

1. In the AWS console, Amazon Bedrock, **London (eu-west-2)**: enable access to *Titan Text Embeddings V2*.
2. `aws sso login` (or set `AWS_PROFILE`).
3. In `.env.local`: `EMBEDDINGS_PROVIDER=bedrock`, then restart `pnpm --filter web dev`.
4. Delete the test document, then upload your seminars. Vectors from `dev-hash` and Bedrock are not comparable, so press **Re-process** on any document indexed before the switch.

## Hosted Supabase (when you deploy the UK cell)

- Create the project in **London (eu-west-2)**, then `pnpm supabase link` and `pnpm supabase db push`.
- In the project's API settings, add `kb`, `billing` and `audit` to the exposed schemas (the migrations already deny practice users access to them).
- In Auth settings, turn off public sign-ups: practices are invited.
- Run `seed:admin` once with `--allow-remote`, then remove the password from your env file.

## Design notes

- **Pilot is silent by construction.** Billing lives in the `billing` schema with no grants to practice roles. The only signal a practice can get is `workspace_flags().show_billing`, which is false during the pilot. Even server code cannot write `state` directly: every change goes through `billing.transition()`, which enforces the allowed moves (for example, only a Stripe webhook can mark a practice paid) and logs them.
- **The paywall cannot fire early by accident.** `pilot_active → conversion_required` refuses before `eligible_at` (day 30) unless you pass `p_force`.
- **The audit log records what changed, never row contents**, so patient data can never leak into it. Edits are blocked for every role, and `audit.verify_chain()` detects tampering even by a database owner who disables the guard.
- **Duplicate uploads are rejected** by SHA-256, and the ingestion job re-checks the hash of the stored file before reading it.

## Next: Sprint 2

Practice onboarding plus the automated Brand & Theme Extractor (website/social → Brand Kit editor), built on `practice_brand_profiles` and the `brand-assets` bucket from this sprint.
