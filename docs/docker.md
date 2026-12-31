# Running Sahaba with Docker

The image runs the whole platform on one port: the built site, the prerendered public pages and the API worker
(accounts, sync and AI analysis) on the local Workers runtime (workerd), started by Wrangler. Accounts and synced data are
stored in a local D1 (SQLite) database under `/data`.

## Quick start

```bash
docker build -t sahaba .
docker run --rm -p 8787:8787 -v sahaba-data:/data sahaba
```

Open http://localhost:8787. Or with Compose:

```bash
docker compose up --build
```

## Configuration

All variables are optional and are read at container start. Nothing secret is stored in the image.

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Enables AI analysis, the assistant and interviews. Without it the platform uses its demo mode. |
| `AI_MODEL` | Overrides the AI model name. |
| `SAHABA_ADMIN_EMAILS` | Comma-separated admin emails. |
| `PORT` | Port inside the container (default `8787`). |
| `DATA_DIR` | Where the local D1 database is stored (default `/data`). |

Pass secrets at run time, for example `docker run --env-file .env.docker ...` with a file that is git-ignored, and never
bake them into the image. Only the variables above are forwarded to the worker; the entrypoint writes them to a private
temporary file (mode 600) that is deleted when the container stops.

## What is and is not included

- Included: every page, the design tools, guest mode, accounts and sync (local D1), AI features when a key is set.
- Not included: Cloud Intelligence scans of real AWS accounts. They need the platform AWS identity, which is configured
  only on the Cloudflare deployment. The container does not forward AWS credentials to the worker.

## How the image is built

1. `npm ci` and `npm run build` produce `dist/` (site and prerendered pages).
2. `scripts/docker-wrangler-config.mjs` derives two configs from `wrangler.jsonc`, so the image never drifts from
   production: one to bundle the worker (`wrangler deploy --dry-run --outdir`), one to run the bundle without rebuilding.
3. The runtime stage contains only `dist/`, the worker bundle, the runtime config and a pinned Wrangler
   (`WRANGLER_VERSION` build argument). It runs as the non-root `node` user and has a health check on `/api/me`.

## Notes

- Data persists in the `/data` volume. Remove the volume to start from an empty database.
- On start, Wrangler tries to fetch Cloudflare's `Request.cf` sample object. Without internet access it logs a warning
  and continues with a placeholder; this is harmless.
- The container is meant for local use, contributors and self-hosted demos. Production stays on Cloudflare Workers.
