# AutoFlow Deployment Guide

This guide describes the current deployment baseline for AutoFlow.

AutoFlow is still in transformation from a legacy NoteFlow codebase. The current deployment priority is to keep the Vue + NestJS + PostgreSQL application buildable and reproducible while product-facing language and business modules are refactored.

## 1. Build

Run local CI before packaging:

```powershell
npm.cmd run ci:local
```

Or run builds individually:

```powershell
npm.cmd --workspace frontend run build
npm.cmd --workspace backend run build
```

## 2. Environment

Backend environment variables are loaded from `backend/.env`.

Required production variables:

```env
NODE_ENV=production
PORT=3000

DB_HOST=
DB_PORT=5432
DB_USERNAME=
DB_PASSWORD=
DB_DATABASE=
DB_SYNCHRONIZE=false
DB_MIGRATIONS_RUN=false

JWT_SECRET=
JWT_EXPIRES_IN=7d

ENABLE_ADMIN_BOOTSTRAP=false
```

Optional integration variables:

```env
ANTHROPIC_API_KEY=
SERPAPI_KEY=
GOOGLE_API_KEY=
GOOGLE_SEARCH_CX=
HOSTIO_API_KEY=
ENABLE_MOCK_SEARCH=false
DAILY_SEARCH_LIMIT=250

SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
```

Production must provide `JWT_SECRET`. Do not rely on a fallback secret.

## 3. Upgrade the existing production database

For the running HyperZone site, follow the [production update guide](docs/manuals/HyperZone生产部署指导手册.html). Keep the current database, credentials, uploads, grants and sync checkpoints. Leave both `DB_SYNCHRONIZE` and `DB_MIGRATIONS_RUN` set to `false`.

From the new release root, using the production service configuration, run the read-only check.

```sh
node scripts/deployment/migrate-compiled.mjs plan
```

- On error, stop and reconcile the package, target and migration history.
- With no pending migrations, switch the application release directly. No database export or restore is needed.
- With pending migrations, review the listed changes, verify the recovery point and drain writes and workers for incompatible changes. Run the following once from a single release job before switching. Confirm the plan is clear.

```sh
node scripts/deployment/migrate-compiled.mjs upgrade
node scripts/deployment/migrate-compiled.mjs plan
```

Keep published migrations immutable. Add compatible structures first, backfill in resumable batches when necessary and remove obsolete structures in a later release after the rollback window. Roll back application code only when compatible with the resulting schema. Preserve subsequent production writes.

## 4. Runtime

Build and package the complete application from the repository root:

```powershell
npm.cmd run build
```

This builds both workspaces and copies the fresh Vue bundle into `backend/dist/public`.

Start backend in production mode:

```powershell
npm.cmd --workspace backend run start:prod
```

PM2 example:

```powershell
pm2 start backend/dist/src/main.js --name autoflow
```

## 5. Static Assets

Do not commit generated frontend bundles into source control.

Current policy:

- `frontend/dist` is a generated build output.
- `backend/dist` is a generated build output.
- `backend/public` legacy frontend bundles have been removed from source control.
- `npm.cmd run build` packages the current frontend into generated `backend/dist/public`.
- The production backend serves the SPA and supports direct navigation to Vue routes.

## 6. Smoke Checks

After deployment:

- Backend health / API base responds.
- Packaged frontend `/` responds and includes CSP/security headers.
- Login works.
- AutoFlow dashboard loads.
- Workflow list API responds.
- PostgreSQL connection is healthy.
- Search adapters fail clearly if provider keys are missing.
- Production does not silently use mock search results.
- `GET /api/health` reports `status=ok` and `database=up`.
- Admin bootstrap is disabled after intentional first use.

Automated local/CI smoke:

```powershell
npm.cmd run test:prod-smoke
```
