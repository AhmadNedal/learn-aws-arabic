# Sahaba Project Audit (Stage 0)

Status: complete for Stage 0. Audit date: 2026-12-24. Audited revision: `learn-aws-arabic@ad2cea2` (`main`).

This document describes the application as it exists today, before any Cloud Intelligence code is written. Every statement below was checked against the source tree at the audited revision. Nothing in this document describes planned work as done.

---

## 1. Repository overview

| Item | Value |
| --- | --- |
| Public repository | `AhmadNedal/learn-aws-arabic` (MIT, single squashed history + 1 commit) |
| Legacy repository | `AhmadNedal/aws-arabic` (private). Cloudflare Workers Builds still deploys from this repository. Code is identical to the public repository except for `LICENSE`, `CONTRIBUTING.md` and `.github/` |
| Production URL | https://aws.ahmadnedal.me |
| Source size | ~32,200 lines of TypeScript/TSX under `src/`, ~750 lines under `worker/` and `api/` |
| Node.js used for the audit | v22.23.5 |

Top-level layout:

```
api/                 Server handlers shared by Cloudflare Workers, Vercel and the Vite dev server (AI endpoints, /api/me stub)
worker/              Cloudflare Worker entry point, auth, D1 schema, sync, HTTP helpers
src/                 React SPA (pages, components, stores, services, data, localization, SEO)
pwa/                 Service worker template (generated at build time)
scripts/prerender.mjs  Static prerendering of public pages + sitemap.xml + robots.txt
public/              Static assets, official AWS Architecture Icons (public/aws-icons, 69 SVGs + LICENSE.txt)
wrangler.jsonc       Worker config: static assets, D1 binding, observability
vercel.json          Alternative Vercel deployment (SPA rewrites)
```

## 2. Technology stack (verified from package.json and configs)

| Layer | Technology |
| --- | --- |
| UI | React 19, React Router 8 (`createBrowserRouter`), Tailwind CSS v4, Framer Motion, Recharts, lucide-react |
| State | Zustand 5 with `persist` middleware over `localStorage` (`src/services/storageService.ts`) |
| Diagrams | `@xyflow/react` 13, `@dagrejs/dagre` for auto layout |
| Validation | Zod 4 (server request bodies, AI responses) |
| Build | Vite 8, TypeScript ~7.0 (`tsc -b` over `tsconfig.app.json` and `tsconfig.node.json`) |
| Lint | oxlint (`.oxlintrc.json`: react, typescript, oxc plugins) |
| Server | Cloudflare Workers (`worker/index.ts`), D1 (`aws-arabic-db`, binding `DB`), static assets binding `ASSETS` |
| AI | Anthropic Messages API called with `fetch` from the server only |
| Analytics | Microsoft Clarity, injected in `index.html` only when `location.hostname === 'aws.ahmadnedal.me'` |
| Deployment | Cloudflare Workers Builds runs `npx wrangler deploy`; `wrangler.jsonc` sets `build.command = npm run build` |

Not present in the repository: `wrangler` as a dev dependency, `@cloudflare/workers-types`, any test runner, any test file, Prettier configuration, `nodejs_compat` compatibility flag, D1 migration files.

## 3. Server architecture

### 3.1 Worker entry point (`worker/index.ts`)

- Routes `/api/*` and `/` through the Worker (`assets.run_worker_first`). Everything else is served from `dist/` with SPA fallback.
- `/api/analyze`, `/api/assistant`, `/api/interview`: `GET` reports whether `ANTHROPIC_API_KEY` is configured; `POST` calls the shared handler in `api/*.ts`. AI calls are rate limited per user or per IP (`AI_LIMITS`, 1-hour fixed window).
- `/api/me`, `/api/auth/*`, `/api/sync*`: accounts and cross-device sync. When the `DB` binding is missing the platform runs in guest mode (`/api/me` returns `{ enabled: false }`).
- Every mutating request must pass `sameOrigin()` (Origin host check, falling back to `Sec-Fetch-Site`). This is the CSRF defence.
- Errors inside `/api/*` are caught, logged with `console.error`, and returned as `{ error: 'server_error' }` (500). Error identifiers are stable snake_case strings; the client maps them to Arabic text.
- `Env` is typed by hand (`ASSETS`, `DB?`, `ANTHROPIC_API_KEY?`, `AI_MODEL?`).

### 3.2 HTTP helpers (`worker/http.ts`)

`json()` (adds `cache-control: no-store`), `clientIp()` (`cf-connecting-ip`), `sameOrigin()`.

### 3.3 Database (`worker/db.ts`)

- D1 types are declared by hand (subset of the real API).
- Schema is created at runtime by `ensureSchema()` once per isolate, using `CREATE TABLE IF NOT EXISTS`. There are no migration files, no schema version table, no foreign keys.
- Existing tables:

| Table | Columns | Notes |
| --- | --- | --- |
| `users` | `id` (UUID), `email` (unique), `name`, `password_hash`, `created_at` | No email verification |
| `sessions` | `token_hash` (SHA-256 of token), `user_id`, `expires_at`, `created_at` | Index on `user_id`; expired rows purged probabilistically (10% of logins) |
| `user_data` | `user_id`, `kind` (`profile`/`learning`/`architectures`), `data` (JSON text), `updated_at` | Composite PK; optimistic concurrency via `base` timestamp |
| `rate_limits` | `key`, `window_start`, `count` | Fixed-window counter via UPSERT; rows are never deleted |

- `rateLimit(db, key, limit, windowSec)` is the only rate-limiting primitive.

### 3.4 Authentication (`worker/auth.ts`)

- Email + password. PBKDF2-SHA256, 100,000 iterations (Workers maximum), random 16-byte salt.
- Session token: 32 random bytes, base64url, stored only as SHA-256 hash. Cookie `sahaba_session`: `HttpOnly; Secure; SameSite=Lax; Max-Age=30 days`.
- Login rate limits: 20 per IP and 10 per email per 15 minutes; constant-cost verification for unknown emails.
- Password change revokes all sessions. Account deletion (`DELETE /api/me`) deletes `user_data`, `sessions`, `users` in one batch. Any new user-owned table must be added to this deletion path.
- `currentUser(db, request)` is the only authorization primitive. There is no role model (no admin role).

### 3.5 Sync (`worker/sync.ts`)

Per-user JSON documents (max 900,000 bytes) with conflict detection (409 returns the newer document). Saved architectures live inside the `architectures` document, not in their own table.

### 3.6 AI integration (`api/analyze.ts`, `api/assistant.ts`, `api/interview.ts`)

- Plain `fetch` to `https://api.anthropic.com/v1/messages`, model from `AI_MODEL` (default `claude-sonnet-5-5`).
- `analyze`: request body capped at 60,000 bytes; the model must return JSON; `extractJson()` takes the outermost `{...}`; the result is validated with a Zod schema that is a hand-maintained copy of `src/services/analysisSchema.ts`. Invalid output returns `invalid_ai_response` (502).
- `assistant`: Zod-validated request (bounded message count, node and edge counts), streamed plain-text response.
- When the key is missing the frontend shows an explicit demo mode; demo output is never labelled as AI.
- Prompts are in Arabic. The request already carries precomputed "facts" (cost, single points of failure) so the model explains rather than invents. This grounding pattern is the right foundation for the AI Cloud Advisor.

### 3.7 Local development

`npm run dev` runs Vite. The `local-api` Vite plugin serves `api/analyze`, `api/assistant` and `api/me` through `ssrLoadModule`. There is no local D1, so accounts and sync are disabled locally. Cloud Intelligence will need `wrangler dev` (Miniflare D1/Workflows) for local backend work.

## 4. Frontend architecture

### 4.1 Routing (`src/App.tsx`)

`createBrowserRouter` with lazy pages. Public content routes (services, paths, challenges, exams, glossary, daily) are wrapped by `AppLayout`. Personal routes (`/builder`, `/achievements`, exam runner/results, `/my-architectures`, `/settings`) are wrapped by `RequireOnboarding`, which only checks the local onboarding flag, not a server session. A Cloud Intelligence route group must add a real session guard.

### 4.2 Navigation (`src/components/layout/navigation.ts`)

Sections of `NavItem { to, label, icon, tour? }`. `allNavItems` also feeds the command palette. New sections plug in here.

### 4.3 Localization (`src/localization/ar.ts`, `index.ts`)

A single exported object `ar` (~1,370 lines) grouped by feature (`nav`, `builder`, `tools`, `daily`, `account`, `errors`, ...). `t` is an alias of `ar`. Functions are used for interpolation (for example `number: (n) => ...`). The file is not Prettier-formatted and must not be reformatted. A new top-level `cloud` group is the natural home for Cloud Intelligence strings.

### 4.4 Stores (`src/store/`)

`architectureStore` (current design, versions, `saved` designs), `learningStore` (progress, streaks, badges, daily answers), `userStore`, `uiStore` (toasts, dialogs), `reminderStore`. All persisted to `localStorage` and synced through `syncService` when signed in. Cloud Intelligence data is server-owned and must not be persisted to `localStorage` or synced through `user_data`.

### 4.5 API client (`src/services/accountService.ts`)

`call<T>()` wraps `fetch` (`credentials: 'same-origin'`), parses JSON, throws `ApiError(status, code, body)`. Reuse this pattern (a new `cloudApi` object) instead of creating a second client.

### 4.6 Architecture builder data model (`src/types/index.ts`, `src/utils/graph.ts`)

- `ArchitectureGraph = { nodes: ArchNode[]; edges: ArchEdge[] }`.
- `ArchNode` is `service` (`serviceId`, `label?`, `config`), `note`, or `zone` (`kind`: `region | vpc | az | public-subnet | private-subnet | asg | security-group | datacenter`).
- `ArchEdge` type `labeled` with optional `label`.
- Helpers: `createServiceNode`, `createZoneNode`, `createEdge`, `autoLayout` (dagre), `cleanGraph`, `zoneMembership`.
- `serviceId` values come from `src/data/awsServices.ts`; icons from `public/aws-icons/` through `ServiceIcon`.

The zone model already covers Region, VPC, AZ and subnets, so discovered infrastructure can be rendered without changing the builder model.

### 4.7 Reusable analysis code

| Module | What it does | Reuse for Cloud Intelligence |
| --- | --- | --- |
| `src/services/iacImport.ts` (1,093 lines) | Parses Terraform/CloudFormation into resources, maps resource types to `serviceId`, infers edges, groups into zones, lays out | High: the resource-kind mapping, ownership/zone assignment and graph building can be extracted and fed with discovered resources instead of parsed IaC |
| `src/services/iac/*` | Generates Terraform/CloudFormation/ZIP from a graph | Medium: Terraform export of a discovered architecture |
| `src/services/wellArchitected.ts` | Six-pillar review of a designed graph | Low/medium: pillar vocabulary and UI patterns; checks are design-level heuristics, not evidence-based |
| `src/services/costEstimator.ts` | Monthly estimate for a designed graph | Low: hardcoded us-east-1 prices and silent fallbacks (for example an unknown EC2 type falls back to the `t3.medium` price). Acceptable for teaching, not acceptable for real-account cost intelligence |
| `src/services/drSimulator.ts`, `failureSimulator.ts` | Simulations on designed graphs | Low: UI ideas for disaster scenarios |
| `src/services/versionCompare.ts` | Diff between two design versions | Medium: UI patterns for drift display |
| `src/utils/zip.ts` | Dependency-free ZIP writer | Report bundles |

## 5. Build, lint and tests (baseline)

Commands run on the audited revision with the lockfile dependencies:

| Command | Result |
| --- | --- |
| `npm run lint` (oxlint) | Exit 0. 0 errors, 43 warnings: 19 `react(set-state-in-effect)`, 17 `react(only-export-components)`, 4 `react(purity)`, 2 `react-hooks(exhaustive-deps)`, 1 `react(refs)` |
| `npm run build` | Exit 0 in ~8 s. `tsc -b` passes, Vite build passes, prerender writes 91 pages + `sitemap.xml` + `robots.txt`. `dist/` is 5.8 MB |
| Automated tests | None. There is no test runner and no test file in the repository |

The 43 lint warnings are pre-existing and are not in scope for Cloud Intelligence. New code must not add warnings.

## 6. Existing defects and risks found during the audit

| # | Finding | Impact | Recommendation |
| --- | --- | --- | --- |
| D1 | No automated tests of any kind | Regressions are caught manually | Introduce a test runner in Stage 1 (see roadmap) |
| D2 | `vite.config.ts` `local-api` serves `analyze`, `assistant`, `me` but not `interview` | AI interviewer cannot be tested with `npm run dev` | Add `interview` to the list (one-line fix, outside Cloud Intelligence scope) |
| D3 | Daily challenge question order depends on the whole question bank (`src/data/daily.ts`) | Adding a question changes today's question for everyone | Append new questions after the existing rotation |
| D4 | After importing Terraform/CloudFormation, "fit view" can cut the leftmost node | Cosmetic | Re-run `fitView` after layout settles |
| D5 | D1 schema has no versioning, no foreign keys, no migrations | Every new table must be added carefully to `ensureSchema` and to account deletion | Add a versioned migration runner before adding Cloud Intelligence tables |
| D6 | `rate_limits` rows are never deleted | Slow unbounded growth (one row per distinct key) | Periodic cleanup of expired windows |
| D7 | No email verification | Any email can be registered; acceptable for learning data, weak for infrastructure data | Not required for AWS ownership (ownership is proven by role assumption), but consider before reports can be emailed |
| D8 | No security headers (`public/_headers` only sets cache headers): no CSP, no `X-Frame-Options`/`frame-ancestors`, no `Referrer-Policy`, no HSTS header from the app | Pages that will show infrastructure data could be framed; XSS impact is larger without CSP | Add headers for the whole site, strict ones for `/cloud/*` |
| D9 | Microsoft Clarity records sessions on every page of the production host | Clarity would capture account IDs, ARNs, resource names and findings shown on Cloud Intelligence pages and send them to a third party | Do not load Clarity (or mask the whole page with `data-clarity-mask`) on Cloud Intelligence routes; document in the privacy notice |
| D10 | `RequireOnboarding` only checks a local flag | Fine for learning pages; insufficient for account data | Cloud Intelligence routes need a server-session guard |
| D11 | Analysis schema duplicated between `api/analyze.ts` and `src/services/analysisSchema.ts` by hand | Drift risk | Share schemas from one module that both bundles can import |
| D12 | Existing source comments are in Arabic | Conflicts with the new English-only engineering rule | Do not rewrite existing files for this; all new files are English-only |

## 7. Deployment constraints that shape the design

- The Worker deploys from the legacy private repository. Changes made only in `learn-aws-arabic` do not reach production until Cloudflare is re-linked or the code is mirrored. No Stage of this mission will change deployment configuration without approval.
- The Cloudflare plan of the production account is not known from the repository. The Workers Free plan allows 10 ms of CPU time per invocation and 50 subrequests per request, while Workers Paid allows up to 5 minutes of CPU and 10,000 subrequests by default. A real AWS discovery engine (SigV4 signing, XML/JSON parsing, thousands of API calls) is not feasible within the Free plan limits; see `SYSTEM_ARCHITECTURE.md` section 4.
- `compatibility_date` is `2026-12-01` and no `nodejs_compat` flag is set. Using the official AWS SDK v3 in the Worker would require evaluating `nodejs_compat`.
- D1 has a hard 10 GB per-database limit on Workers Paid (500 MB on Free), and 1,000 queries per Worker invocation on Paid (50 on Free).
- Workers Builds runs `npm run build` and `npx wrangler deploy`. Runtime schema creation (`ensureSchema`) is the existing way tables appear in production without manual commands; a migration runner should keep that property.

## 8. Integration strategy (summary)

1. Keep one Worker. Add a `cloud` API namespace (`/api/cloud/*`) routed from `worker/index.ts` into a new `worker/cloud/` module tree, reusing `json`, `sameOrigin`, `currentUser`, `rateLimit`.
2. Keep D1 as the system of record. Add a versioned migration runner, then Cloud Intelligence tables with foreign keys to `users` and `ON DELETE CASCADE`, and extend account deletion.
3. Run scans asynchronously with Cloudflare Workflows (durable steps and retries), not inside HTTP requests.
4. Keep the deterministic engines (normalization, rules, cost math, drift, graph generation) as pure TypeScript modules with no Worker or React dependencies, so they can be unit-tested and shared by the Worker and the UI.
5. Add a `/cloud` route group in the SPA behind a session guard, a `cloud` localization group in `ar.ts`, and a navigation section. Reuse the builder (read-only canvas) for discovered architecture.
6. Extend the existing grounded-AI pattern: the advisor receives verified, summarized facts produced by the engines and must cite finding IDs.

Details: `SYSTEM_ARCHITECTURE.md`, `SECURITY_ARCHITECTURE.md`, `IMPLEMENTATION_ROADMAP.md`.
