# Rollback Runbook

## Scope

How to revert each deployable unit of this repo: the API (Supabase Edge
Function), the database (Prisma migrations), the web site (GitHub Pages), and
mobile builds (EAS).

## 1. API rollback (Supabase Edge Function)

The API is the Edge Function `api`, deployed by `.github/workflows/supabase.yml`.

1. Revert the bad commit on `main` (`git revert <bad-commit>`). The push
   redeploys the function from the reverted code. To redeploy an older commit
   without a new one, run **Actions → Deploy API to Supabase** from that commit.
2. If the bad deploy only fails at boot (a missing or wrong setting), fix the
   repository secret and re-run the workflow; it copies the secrets to the
   function before deploying.
3. Verify after rollback: `GET https://<ref>.supabase.co/functions/v1/api/health`
   returns 200 and a login works from the web site.

## 2. Database rollback (Prisma)

Migrations are forward-only in production (`prisma migrate deploy`).

1. **Preferred:** deploy a new commit containing a forward fix migration
   (`npx prisma migrate dev --name revert_<change>`), never
   `migrate resolve --rolled-back` on a live DB.
2. **Emergency (data corruption, bad migration):**
   - Stop writes: pause the project or delete the `api` function in the
     Supabase dashboard until the restore is done.
   - Restore: take the latest `pg_dump` (see DEPLOYMENT.md §7 backup policy),
     create a fresh database, `pg_restore` into it, then
     `npx prisma migrate deploy` and repoint `DATABASE_URL`.
   - If the provider supports point-in-time recovery (managed Postgres), use
     that instead of a dump — it loses at most the last few minutes.
3. Recover the secret material (`JWT_SECRET`, `STORAGE_SECRET_KEY`) from the
   secrets manager; a restored DB without them cannot validate sessions.

## 3. Web site rollback (GitHub Pages)

The Pages workflow builds from a commit. Roll back by re-running the workflow
on the previous good commit:

```
git revert <bad-commit>   # or: git push --force-with-lease origin <good-sha>:main
```

Then re-run **Actions → Deploy web** on the restored HEAD. The consistency
guard will refuse to publish if `EXPO_PUBLIC_API_URL`/`CLIENT_URL` don't match,
which is itself a useful rollback tripwire.

## 4. Mobile builds (EAS)

Expo keeps every EAS build. Roll back by republishing:

- OTA (JS-only changes): `eas update --rollback` (or republish the last good
  update channel revision).
- Native changes: bump the build number, rebuild from the good commit
  (`eas build --profile production`), resubmit to the stores. Store rollback
  is a new forward release, not a removal — plan for it.

## 5. Media layer

On Supabase Storage, deleted files cannot be restored, so back up the
`quran-review-media` bucket on a schedule if recordings must be kept. On a
self-hosted S3 store, enable bucket versioning (DEPLOYMENT.md §7) and restore
the previous object version to undo a bad overwrite or delete.

## Drill

Run a rollback drill at least quarterly: redeploy the API from the previous
commit, verify `/health` + login, roll forward again. Quarterly restore test of the DB dump is
documented in DEPLOYMENT.md §7.3.
