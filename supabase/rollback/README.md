# Undoing the 23 December 2026 release

Rehearsed on a restored copy of live: after the undo, every table, rule and function matched the version before it.

**Order matters: put the old app back first, then the old database rules.** The new app needs the new rules.

1. **App.** Vercel → chairside-studio → Deployments → the production deployment for commit `dcd2045` → Instant Rollback. Then on GitHub, revert the merge commit on `main`, so the next deploy doesn't bring it back.
2. **Database.** Supabase → chairside-dev → SQL editor → run `20261223_undo.sql`. It runs in one go: if any line fails, nothing changes.
3. **Check.** Sign in, open a design, open a treatment page.

What the undo does and doesn't do:
- Signatures, settings and the new columns are kept in the schema `undo_20261223`, not deleted.
- Designs and pages that went back to draft stay in draft. Approve them again.
- Practices on a free month become open-ended pilots, which is how the old version worked.

If data itself were ever damaged, restore from the backup with `packages/db-tests/e2e/restore.ts`. The backup file is kept outside the repository, because it holds practice data. It doesn't include sign-in passwords (Supabase holds those) or uploaded files, and this release touches neither.
