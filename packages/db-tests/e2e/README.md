# Local end-to-end attack test

Runs the real built app against an in-memory database with every migration applied, then attacks it as each kind
of user. No cloud, no keys, no real data. `local-supabase.ts` stands in for Supabase's REST, sign-in and storage;
the database rules are the real ones. It isn't Supabase itself, so repeat the sign-in and storage checks on a real project.

1. Set the variables: `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`,
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_test_only_key`, `SUPABASE_SECRET_KEY=sb_secret_local_test_only_key`,
   `APP_URL=http://localhost:3000`, plus any `LINK_HASH_SALT` and a 32-byte base64 `VAULT_MASTER_KEY`.
2. `apps/web/node_modules/.bin/tsx packages/db-tests/e2e/start.ts`
3. In `apps/web`: `npx next build && npx next start -p 3000`
4. `python3 packages/db-tests/e2e/attack.py` (needs Playwright for Python and Chrome)

## Rehearsing on a backup

`ARC_BACKUP=/path/to/backup.json` makes the database suite and `start.ts` run on a restored backup instead of an empty database.
Never commit a backup. `live-check.sql` can be run on a live database: it uses made-up practices and always undoes itself.
