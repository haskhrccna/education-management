# Deployment Guide

## Production: Supabase + GitHub Pages

The whole system runs on two free services:

| Part | Where | Set up by |
| --- | --- | --- |
| Web site | GitHub Pages | `.github/workflows/pages.yml` |
| API | Supabase Edge Function `api` | `.github/workflows/supabase.yml` |
| Database | Supabase Postgres, schema `app` | Prisma migrations, run by the same workflow |
| Files (recordings, report PDFs, certificates) | Supabase Storage, private bucket `quran-review-media` | created by the API on first use |
| Mushaf page images | Supabase Storage, public bucket `mushaf-pages` | `packages/server/scripts/upload-mushaf-to-supabase.mjs` |
| Live chat, alerts, halaqa calls | Supabase Realtime (Broadcast) | nothing to set up |
| Weekly digest, streak reminders, recurring slots | Supabase Cron | the deploy workflow, when `CRON_SECRET` is set |

The phone app and the web site are the same client and both call the one API,
so they share one database.

### How the API runs on Supabase

`packages/server/scripts/build-edge.mjs` bundles the Express server with Deno
into `supabase/functions/api/server.js` (git-ignored). Prisma runs through the
`pg` driver adapter, with its query compiler embedded in the bundle. On the
edge (`src/edge-env.ts`) there is no Redis, so background work runs inline;
files go to Supabase Storage; only `/tmp` is written to.

The function is called "api" and serves every path under it:

- Health: `https://<ref>.supabase.co/functions/v1/api/health`
- API base for the clients: `https://<ref>.supabase.co/functions/v1/api/v1`

Limits to know about (free plan): 2 s of CPU per request, 256 MB memory,
50 MB per stored file, outbound mail only on port 465. Share images for
WhatsApp previews need a native library and answer 503 on the edge.

### One-time setup

1. **Database connection strings.** Supabase dashboard → **Connect** → copy the
   two **Shared Pooler** strings:
   - Transaction pooler (port `6543`) + `?pgbouncer=true&schema=app` → `DATABASE_URL`
   - Session pooler (port `5432`) + `?schema=app` → `DIRECT_URL`

   `schema=app` keeps every table out of the `public` schema, which Supabase's
   REST API exposes to anyone holding the public anon key. Never drop it.
2. **Access token.** supabase.com/dashboard/account/tokens → generate one.
3. **Repository secrets** (GitHub → Settings → Secrets and variables → Actions
   → *Secrets*):

   | Secret | Value |
   | --- | --- |
   | `SUPABASE_ACCESS_TOKEN` | the token from step 2 |
   | `SUPABASE_PROJECT_REF` | the project's reference id |
   | `DATABASE_URL`, `DIRECT_URL` | from step 1 |
   | `JWT_SECRET` | 64+ random characters: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` |
   | `CLIENT_URL` | the site's origin, e.g. `https://<user>.github.io` |
   | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | your SMTP account. `EMAIL_PORT` must be `465` |
   | `CRON_SECRET` | another long random string; turns on the scheduled jobs |
   | `EXPO_ACCESS_TOKEN` | optional, see Push notifications |

   The deploy workflow copies these into the function's secrets on every run.
4. **Repository variables** (same page → *Variables*):
   - `EXPO_PUBLIC_API_URL` = `https://<ref>.supabase.co/functions/v1/api/v1`
   - `CLIENT_URL` = the same value as the secret above
   - `EXPO_PUBLIC_MUSHAF_BASE_URL` = `https://<ref>.supabase.co/storage/v1/object/public/mushaf-pages`

   The Pages workflow refuses to publish unless `EXPO_PUBLIC_API_URL` is an
   `https://` URL and `CLIENT_URL` equals the site's own origin.
5. **Deploy.** Actions → *Deploy API to Supabase* → Run workflow (it also runs
   on every push to `main` that touches the server). It migrates the database,
   sets the function's secrets, deploys, checks `/health`, and schedules the
   jobs. Then run *Deploy GitHub Pages*.
6. **Mushaf images.** On a computer that has the scanned Mushaf PDF:

   ```bash
   pip install pymupdf pillow
   python3 packages/server/scripts/extract_mushaf_pages.py /path/to/mushaf.pdf
   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> \
     node packages/server/scripts/upload-mushaf-to-supabase.mjs
   ```

   The service role key is under Project Settings → API Keys. Keep it off the
   web site and out of git.
7. **Phone app builds** use the same API: `mobile/eas.json` →
   `build.production.env.EXPO_PUBLIC_API_URL` (and
   `EXPO_PUBLIC_MUSHAF_BASE_URL`), same values as step 4.
8. **Verify**: open the site, sign in, upload a recording, download a report,
   then sign in as the same user in the app.

Supabase pauses free projects after a week without activity. Restore a paused
project from its dashboard; the API cannot reach the database until then.

### Rolling back

Re-run *Deploy API to Supabase* on the last good commit (or revert the bad
commit on `main`). Database rollbacks follow `docs/ROLLBACK.md` §2.

### Push notifications (phones only)

The app registers an **Expo push token** after sign-in, and the server sends it
through Expo's push service (`services/fcm.service.ts`). Raw FCM tokens still
go through Firebase Admin if `FIREBASE_*` is set. One-time owner setup:

1. `cd mobile && eas init`: writes `expo.extra.eas.projectId` into
   `app.json`. Without it the app skips registration (logged as a warning).
2. `eas credentials`: upload an **FCM V1 service-account key** (Android) and
   an **APNs key** (iOS) to the EAS project. Expo relays pushes with these.
3. Optional: if "enhanced push security" is on for the Expo project, set
   `EXPO_ACCESS_TOKEN` as a repository secret (copied to the function on deploy).
4. Rebuild the app (`eas build`); Expo Go cannot receive this project's pushes.

The web site does not register for push. A token moves to whoever signed in
last on that phone and is cleared on logout. A token Expo reports as
`DeviceNotRegistered` is dropped.

### Halaqa live audio

Audio-only WebRTC between everyone in a room (a full mesh, which suits halaqa-sized
groups). The phone app uses `react-native-webrtc` (a native module, so use a
dev client or EAS build, not Expo Go). The web site uses the browser's WebRTC.
Peers connect over STUN (`stun.l.google.com`) by default, which works for most
home Wi-Fi. For phones on mobile data or strict NAT, add a TURN relay at build
time: `EXPO_PUBLIC_TURN_URL` (e.g. `turns:turn.example.com:443`),
`EXPO_PUBLIC_TURN_USERNAME`, `EXPO_PUBLIC_TURN_CREDENTIAL`. These are baked into
the bundle, so use a TURN service that restricts its credentials to this app.

### Object storage covers every file the database references

On Supabase this is automatic (`STORAGE_PROVIDER=supabase`, set by
`src/edge-env.ts`, uses the function's own service key). On a self-hosted
server, `STORAGE_ENABLED=1` (§1) is not optional on an ephemeral host. With it set,
recitation recordings, report PDFs and completion certificates all live in the
bucket, so they survive a redeploy; rows created before the bucket existed keep
being served from local disk. Share images are a render cache and stay local by
design. Without a bucket, use a persistent volume for `uploads/`, `reports/`
and `certificates/` — the compose file mounts all three.

## Self-hosting instead (Docker)

Everything below is for running the API on your own server rather than on
Supabase.

## Production Deployment Checklist

### 1. Environment Setup

Create a `.env` file in `packages/server/` with production values:

```bash
NODE_ENV=production
PORT=4000
DATABASE_URL=postgresql://user:pass@db-host:5432/education?schema=public
JWT_SECRET=your-256-bit-secret-here-min-32-chars
JWT_EXPIRES_IN=7d

# Redis (required for queues and caching)
REDIS_URL=redis://redis-host:6379

# Email (required for notifications)
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-app-password
EMAIL_FROM=noreply@your-domain.com

# Firebase Cloud Messaging (optional, for push notifications)
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-...@your-project.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"

# Public API URL (required in production for public verify/share images)
PUBLIC_API_URL=https://api.your-domain.com

# Shared media layer (S3-compatible — MinIO locally, any S3 provider in prod).
# One bucket serves BOTH the web app and the mobile app.
STORAGE_ENABLED=1
STORAGE_ENDPOINT=https://minio.your-domain.com
STORAGE_ACCESS_KEY=your-access-key
STORAGE_SECRET_KEY=your-secret-key
STORAGE_BUCKET=quran-review-media
STORAGE_PUBLIC_BASE_URL=https://media.your-domain.com

# Workers
ENABLE_WORKERS=true
```

### 2. Database Migration

```bash
cd packages/server
npx prisma migrate deploy
```

Only run `npx prisma db seed` intentionally for a new/demo environment. Do not
seed production after real users exist.

### 3. Docker Deployment

**Production: use `deploy/`** — `deploy/docker-compose.prod.yml` is the
supported production stack (API + Postgres 17 + Redis 7 + MinIO + Caddy with
automatic HTTPS + nightly off-host backups, only ports 80/443 published,
non-root containers, healthchecks). See `deploy/README.md` for the
fresh-VM walkthrough, upgrades, rollback and restore drills.

The compose file below is the **local development** stack (ports exposed to
the LAN by design):

```bash
cd packages/server
npx prisma migrate deploy
docker-compose -f docker-compose.yml up -d
```

Services:

- API: port 4000
- PostgreSQL: port 5432
- Redis: port 6379

### 4. Reverse Proxy (Nginx)

```nginx
server {
    listen 443 ssl http2;
    server_name api.your-domain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://localhost:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### 5. Health Monitoring

- Health endpoint: `GET /api/health`
- Prometheus metrics: `GET /metrics`
- Swagger docs: `GET /api/docs`

### 6. SSL/TLS

Enable HSTS is already configured in Helmet. Ensure:

- SSL certificate is valid
- HTTPS redirects are in place
- `CLIENT_URL` env var matches your frontend domain

### 7. Backup Strategy

```bash
# Database backup
docker exec education_db pg_dump -U postgres education > backup_$(date +%Y%m%d).sql

# Uploads backup
tar -czf uploads_$(date +%Y%m%d).tar.gz uploads/
```

**Managed/automated variant (recommended for production).** The daily
`pg_dump` above is a starting point, not a strategy. A production deployment
should additionally:

1. Run `pg_dump` on a schedule (cron / systemd timer / CI nightly job) and
   push the artifact to off-host storage (S3-compatible bucket, the same
   MinIO/S3 setup as the media layer — never keep backups only on the DB VM).
2. If the database is a managed service (RDS, Neon, Supabase, DigitalOcean
   PG), rely on its point-in-time recovery AND keep one logical `pg_dump`
   per day for portability.
3. Test a restore at least once a quarter: restore the latest dump into a
   throwaway Postgres, run `npx prisma migrate deploy` + the schema-parity
   check (`packages/server/scripts/verify-migrations.sh`) and a smoke login.
4. Media files: enable bucket versioning on `STORAGE_BUCKET` so a bad
   overwrite/delete is recoverable independently of the database. Recordings
   are the primary student data — they deserve the same backup discipline as
   the DB.
5. Keep `JWT_SECRET` and `STORAGE_SECRET_KEY` in a secrets manager or
   encrypted backup; restoring the database without them is a half-restore.

### 7b. Prometheus metrics scraping

`GET /metrics` exposes Prometheus-format metrics. Add a scrape job for the API
host (port 4000, path `/metrics`) to your Prometheus instance:

```yaml
scrape_configs:
  - job_name: quran-review-api
    metrics_path: /metrics
    static_configs:
      - targets: ["api.your-domain.com:4000"]
```

Recommended alert rules (see section 9): error rate > 1%, queue backlog
> 100, p95 latency > 1s. The metrics endpoint requires no auth by design —
do NOT expose port 4000 publicly beyond the reverse proxy; scrape over the
private network.

### 8. Scaling

- **Horizontal**: Run multiple API containers behind a load balancer
- **Redis**: Use Redis Sentinel or Cluster for HA
- **Database**: Use PostgreSQL read replicas for read-heavy workloads
- **Workers**: Run separate worker processes with `ENABLE_WORKERS=true`

### 9. Monitoring

Set up alerts for:

- High error rates (> 1%)
- Slow queries (> 500ms)
- High memory usage (> 80%)
- Queue backlog (> 100 jobs)
- Database connection pool exhaustion

### 10. Mobile App Build

```bash
cd mobile
eas build --platform ios     # or android
```

Set `EXPO_PUBLIC_API_URL=https://api.your-domain.com/api/v1` for production
builds. Do not hardcode the production API URL in `mobile/src/api/client.ts`.

### 11. Database migrations

Fresh environments are built **from the migration ledger only** — never `db push`:

```bash
cd packages/server
npx prisma migrate deploy
```

Prove the ledger builds the full schema from an empty database (throwaway
Docker Postgres + schema-parity diff):

```bash
packages/server/scripts/verify-migrations.sh
```

The integration suite's globalSetup also runs `migrate deploy`, so every test
run regression-checks the ledger.

### 12. Mushaf page images

The Quran reader serves the 604 scanned Madani pages (KFGQPC) as static WebPs.
They are **not in git** (~51 MB). Populate them on every host:

```bash
pip install pymupdf pillow
python3 packages/server/scripts/extract_mushaf_pages.py /path/to/standard2-quran.pdf
```

(or restore an archived copy of `packages/server/mushaf-pages/` from object storage).

Env vars:

- `MUSHAF_PAGES_DIR` — override the directory (default `packages/server/mushaf-pages`)
- `ALLOW_MISSING_MUSHAF_PAGES=1` — let a production server start with an
  incomplete set (otherwise it refuses to boot, by design — the app must never
  404 the Quran)

In a container the images are **not** in the image: `Dockerfile` sets
`MUSHAF_PAGES_DIR=/app/mushaf-pages` and `docker-compose.yml` mounts
`./mushaf-pages` there. On a managed host, attach a persistent volume at that
path and populate it once, or set `ALLOW_MISSING_MUSHAF_PAGES=1` to launch
without the Mushaf reader.
