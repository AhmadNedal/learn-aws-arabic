# Sahaba Cloud Intelligence: System Architecture

Status: proposed design (Stage 0). Nothing in this document is implemented yet. Sections marked "To verify in Stage 1" are assumptions that must be proven with a spike before they are relied on.

---

## 1. Goals and non-goals

Goals:

- Connect real AWS accounts through cross-account IAM roles with an ExternalId, using only temporary credentials.
- Discover resources across authorized regions, persist normalized snapshots, and analyze them with deterministic, versioned, testable rules.
- Produce evidence-backed findings (security, cost, reliability, performance, architecture), savings estimates without double counting, an architecture graph with relationship confidence, scan-to-scan drift, and grounded AI explanations in Arabic.
- Fit the existing platform: one Cloudflare Worker, D1, the existing auth/session model, the existing React app and builder.

Non-goals for the first releases:

- Any write, remediation or deployment action in customer accounts. The connection is read-only by design.
- Complete AWS coverage. A resource support matrix states exactly what is collected.
- Terraform state drift. Only scan-to-scan drift is in scope until desired state can actually be evaluated.
- Real-time monitoring. Scans are periodic snapshots.

## 2. High-level component view

```
Browser (React SPA, /cloud/*)
   |  same-origin fetch, session cookie
   v
Cloudflare Worker (worker/index.ts)
   |-- /api/auth, /api/sync, /api/analyze ... (existing)
   |-- /api/cloud/* ............ Cloud API (worker/cloud/api/*)
   |        |  authorize(user, accountId) on every account-scoped call
   |        v
   |     D1 (aws-arabic-db) ..... connections, scans, resources, findings, costs, audit log
   |        ^
   |-- Workflow: ScanWorkflow .. durable multi-step scan (worker/cloud/scan/*)
   |        |  per step: assume role -> call AWS APIs -> normalize -> write D1
   |        v
   |     AWS STS (AssumeRole with ExternalId) -> temporary credentials (memory only)
   |     AWS service APIs (read-only, SigV4)
   |
   |-- Anthropic API ........... AI Cloud Advisor (grounded on engine output)
```

Pure engines (no I/O, no Worker or React imports), shared by the Worker and the UI:

```
src/cloud/model/        Zod schemas: resources, relationships, findings, costs, scans (versioned)
src/cloud/normalize/    AWS API responses -> normalized resources (one normalizer per resource type)
src/cloud/rules/        Rule framework + rule catalogue (security, cost, reliability, performance)
src/cloud/cost/         Pricing math, savings calculation, savings aggregation (no double counting)
src/cloud/graph/        Resources + relationships -> ArchitectureGraph (reuses builder types and icons)
src/cloud/drift/        Snapshot comparison
src/cloud/wa/           Finding-to-pillar mapping and scoring
```

The engines live under `src/cloud/` so the SPA can import them (for rendering evidence, recomputing views) and the Worker bundle can import them through relative paths (`tsconfig.node.json` will need `src/cloud` in `include`). The exact folder name follows existing conventions (`src/services/*` is used for client-side logic); `src/cloud/` keeps the large new domain separate from learning features. This is a documented deviation from the mission's suggested `src/services/cloud-intelligence/`: a dedicated top-level folder avoids mixing server-safe engines with browser-only services.

## 3. AWS account connection

Full security analysis: `SECURITY_ARCHITECTURE.md`. Summary of the flow:

1. User opens "Connect AWS account". The Worker creates a `cloud_connections` row in state `pending` with a server-generated ExternalId (UUIDv4 with a `sahaba-` prefix). The user cannot choose or edit it.
2. The UI offers a CloudFormation quick-create link and the raw template. The template creates role `SahabaReadOnly-<suffix>` whose trust policy allows only the Sahaba platform principal, with `sts:ExternalId` equal to the generated value.
3. The user pastes the role ARN (or the stack output). The Worker validates the ARN format and that its account ID is a 12-digit number.
4. The Worker calls `sts:AssumeRole` (with ExternalId, `RoleSessionName = sahaba-<connectionId>`, `DurationSeconds = 900`), then `sts:GetCallerIdentity` with the temporary credentials, and checks that the returned account equals the ARN account.
5. On success the connection becomes `active`; the AWS account ID is stored and becomes immutable for that connection. A second connection of the same AWS account by the same Sahaba user is rejected as a duplicate; the same AWS account connected by two different Sahaba users is allowed only because each has its own role and ExternalId (each customer controls their own role).
6. Credentials are requested per Workflow step and never persisted (Workflow step results are persisted by the platform, so a step must never return credentials).

### 3.1 Platform identity (decision required)

Sahaba needs its own AWS principal to call `sts:AssumeRole`. Two options:

| Option | How it works | Pros | Cons |
| --- | --- | --- | --- |
| A. Broker IAM user | An IAM user in a Sahaba-owned AWS account whose only permission is `sts:AssumeRole` on `arn:aws:iam::*:role/SahabaReadOnly-*`. Its access key is a Cloudflare secret | Simple, well understood | A long-lived AWS key exists on the platform side (not the customer side); needs rotation |
| B. Worker as OIDC issuer (recommended target) | The Worker signs a short-lived JWT with an ES256 key held as a Cloudflare secret and serves `/.well-known/openid-configuration` and JWKS. A broker role in the Sahaba account trusts this issuer via `sts:AssumeRoleWithWebIdentity`, then role-chains into the customer role | No long-lived AWS access key anywhere | More moving parts; role chaining limits each session to 1 hour (fine for 15-minute sessions); the issuer URL must be stable and public |

Both options require a Sahaba-owned AWS account, which is a new external account and therefore needs the owner's approval.

In both options the customer role trusts the same principal: a broker role `arn:aws:iam::<SAHABA_ACCOUNT_ID>:role/SahabaScanBroker`. In option A the broker IAM user first assumes `SahabaScanBroker`; in option B the Worker reaches `SahabaScanBroker` through `AssumeRoleWithWebIdentity`. Either way the second hop into the customer role is role chaining, which limits each customer session to one hour; Sahaba requests 15-minute sessions. Because the customer-facing principal never changes, Sahaba can move from A to B without asking customers to update their stacks. The connection code depends only on an internal `PlatformCredentialSource` interface.

## 4. Execution platform

### 4.1 Why scans cannot run in HTTP requests

A scan of one account is hundreds to tens of thousands of signed API calls (regions x services x pages), each response parsed and normalized. This exceeds what one HTTP request should do, and on the Workers Free plan a Worker gets 10 ms of CPU per invocation and 50 subrequests per request.

### 4.2 Chosen mechanism: Cloudflare Workflows

Workflows provide durable steps with automatic retries, persisted step results, sleeps, and long wall-clock duration. On Workers Paid, each step can use up to 5 minutes of CPU time and a Workflow instance supports up to 10,000 subrequests by default (configurable up to 10 million). Each instance supports 10,000 steps by default, configurable up to 25,000. A non-stream step result is limited to 1 MiB.

Scan design:

- One Workflow instance per scan job (`instanceId = scanId`, which gives idempotent creation).
- Step `plan`: resolve enabled regions (`ec2:DescribeRegions` with the opted-in filter) and the collector list from the permission profile.
- One step per `(region, collector)` pair, for example `us-east-1/ec2.instances`. The step assumes the role, pages through the API with backoff, normalizes, writes resources to D1 in batches, records a stage row (`succeeded | failed | skipped | partial`, counts, error code), and returns only small counters.
- Global services (IAM, S3 bucket list, CloudFront, Route 53, Cost Explorer) run once in a fixed home region.
- Step `relationships`, step `analyze` (rules over the persisted snapshot), step `drift` (compare with previous snapshot), step `finalize`.
- Cancellation: the API marks the scan `cancel_requested`; every step checks it first and exits early. Workflow instances can also be terminated.

Cloudflare Queues are not needed for the first release: Workflows already provide retry and durability per step. Queues (available on the Free plan with 10,000 operations per day) remain an option for fan-out of scheduled scans across many accounts.

### 4.3 Plan requirement (decision required)

Workflow steps on the Free plan get 10 ms of compute and the Free plan includes 3,000 steps per day, which is not enough for real scans. D1 on the Free plan is also limited to 100,000 rows written per day. Cloud Intelligence therefore requires the Workers Paid plan. This is a paid service and needs the owner's approval before Stage 2.

### 4.4 AWS API client layer (to verify in Stage 1)

AWS services use several protocols: AWS Query with XML responses (EC2, IAM, RDS, ELB, SNS, STS, CloudWatch), JSON 1.0/1.1 (DynamoDB, ECS, Cost Explorer, KMS, CloudWatch Logs), REST-JSON (Lambda, API Gateway), REST-XML (S3, CloudFront, Route 53). Workers have no built-in XML parser.

| Option | Notes |
| --- | --- |
| AWS SDK for JavaScript v3 modular clients | Official serializers, paginators and retry strategies (including adaptive retry). Likely needs the `nodejs_compat` flag; bundle size and startup time (1 second limit) must be measured with ~25 clients |
| `aws4fetch` + own protocol layer + small XML parser | `aws4fetch` is a compact SigV4 client for Workers (about 2.5 KB gzipped) with retries and exponential backoff with full jitter. Smallest bundle, but Sahaba would own protocol parsing for every API |

Decision: hide the choice behind an internal `AwsTransport` interface (`call(service, region, operation, params) -> parsed JSON`). Stage 1 spike: build `sts.AssumeRole`, `sts.GetCallerIdentity`, `ec2.DescribeRegions`, `s3.ListBuckets` with the SDK v3 under `nodejs_compat`, measure bundle size, cold start and CPU per call. If within limits, use SDK v3; otherwise use `aws4fetch` with a vetted XML parser. The decision and measurements go into `IMPLEMENTATION_STATUS.md`.

### 4.5 Throttling and retries

- Per-service client-side concurrency limits (for example 2 concurrent calls per service per region) and token-bucket pacing inside a step.
- Exponential backoff with full jitter on `Throttling`, `ThrottlingException`, `RequestLimitExceeded`, `TooManyRequestsException`, 5xx and network errors; give up after a bounded number of attempts and mark the stage `partial` or `failed` with the AWS error code.
- `AccessDenied`/`UnauthorizedOperation` is recorded as `insufficient_permission` for that collector and region, never as "no resources".
- Workflow-level step retries are reserved for unexpected errors; AWS throttling is handled inside the step so retries do not repeat finished pages.

## 5. Normalized resource model

All schemas are Zod, versioned with `schemaVersion`.

```ts
// Illustrative shape, final names are defined in src/cloud/model
Resource {
  schemaVersion: 1
  uid: string              // stable: `${accountId}:${region}:${type}:${nativeId}`
  accountId: string        // 12 digits
  region: string           // 'global' for global services
  service: string          // 'ec2', 's3', ...
  type: string             // 'ec2.instance', 's3.bucket', ...
  nativeId: string         // instance ID, bucket name, ...
  arn?: string
  name?: string
  tags: Record<string, string>   // untrusted strings, length-capped
  config: Record<string, unknown> // whitelisted, normalized configuration (no secrets)
  configHash: string        // SHA-256 of canonical JSON of config + tags
  sourceApi: string         // 'ec2:DescribeInstances'
  firstSeenAt, lastSeenAt, scanId
}

Relationship { from: uid, to: uid, kind: 'attached_to' | 'member_of' | 'routes_to' | 'triggers' | 'reads_from' | ..., confidence: 'confirmed' | 'inferred', evidence: string }

CollectionStatus { scanId, region, collector, status: 'succeeded' | 'partial' | 'failed' | 'skipped' | 'insufficient_permission', itemCount, errorCode?, startedAt, finishedAt }
```

Rules:

- Normalizers whitelist fields. Raw responses are not stored wholesale. Fields that may contain secrets (Lambda environment variables, user data, ECS task definition environment, parameter values) are dropped or reduced to presence flags and key names.
- Evidence shown in findings is copied from `config` paths, so every finding can point at the exact field that triggered it.
- `configHash` drives drift detection and lets unchanged resources skip rewriting.

## 6. Analysis engine

```ts
// Illustrative
Rule {
  id: 'S3.PUBLIC_ACCESS_BLOCK_DISABLED', version: 1,
  category: 'security' | 'cost' | 'reliability' | 'performance' | 'operations' | 'sustainability',
  severity: 'critical' | 'high' | 'medium' | 'low' | 'informational',
  resourceTypes: ['s3.bucket'],
  requires: [{ collector: 's3.buckets' }, { collector: 's3.publicAccessBlock' }],
  titleKey, descriptionKey, remediationKey,   // keys into ar.ts cloud.rules
  references: [url],
  evaluate(resource, ctx): RuleResult        // pure function
}
RuleResult = { status: 'passed' | 'failed' | 'needs_review' | 'not_applicable' | 'insufficient_data' | 'unsupported', evidence: Evidence[], confidence: 'high' | 'medium' | 'low', impact?: SavingsEstimate }
```

- The engine checks `requires` against collection statuses for the resource's region before calling `evaluate`. Missing or denied evidence yields `insufficient_data`, never `passed`.
- Findings are keyed by `(connectionId, ruleId, resourceUid)` for deduplication and history. Rule version changes are recorded on the finding.
- Severity criteria are documented in `ANALYSIS_ENGINE.md` (to be written in Stage 3) and enforced by tests (each rule has a test proving its severity assignment with fixtures).

## 7. Cost intelligence

- Actual spend from Cost Explorer (`GetCostAndUsage`, grouped by service, region, usage type; `GetCostForecast`). Every Cost Explorer API request costs the customer $0.01 per paginated request, so cost collection is opt-in per connection, cached daily, and the number of requests per scan is bounded and shown to the user before enabling.
- Metrics used for rightsizing (CloudWatch `GetMetricData`) are also billed to the customer (pricing to verify in Stage 4) and are batched and bounded the same way.
- Prices for estimates come from the AWS Price List data for the resource's own region. Each price records source, region, SKU/attributes and retrieval date. If no price exists for the exact region and attributes, the estimate is `insufficient_data`; no fallback to another region or instance type.
- Savings aggregation: each recommendation declares the cost component it targets (`resourceUid` + `costComponent`, for example `ec2:instance-hours`). Overlapping recommendations on the same component are grouped and only the best compatible option is counted in totals; alternatives are shown but not summed.
- The existing `src/services/costEstimator.ts` stays as is for designed architectures; it is not used for real accounts.

## 8. Architecture discovery

- Relationships come from configuration (confirmed): instance-to-subnet-to-VPC, ENI attachments, security group membership, target group targets, listener-to-target-group, Lambda event source mappings, SNS subscriptions, EventBridge rule targets, API Gateway integrations, CloudFront origins, RDS subnet groups.
- Inferred relationships (for example Lambda environment variable key names that match a table name) are drawn with a distinct dashed style and labelled "inferred"; unknown relationships are not drawn.
- Graph generation maps resource types to builder `serviceId`s and uses builder zones (`region`, `vpc`, `az`, subnets, `security-group`). The mapping and grouping logic in `src/services/iacImport.ts` is refactored into a shared module so both IaC import and discovery use it.
- Large accounts: the graph defaults to grouped views (per VPC or per service) with counts, expands on demand, and caps the number of rendered nodes. Discovered graphs open in a read-only canvas and can be copied into a new user design; discovery never overwrites saved designs.

## 9. Data model (initial D1 schema)

Principles: every table carries `user_id` or a foreign key that leads to it; foreign keys with `ON DELETE CASCADE` (D1 enforces foreign keys by default; to verify in Stage 1 with `PRAGMA foreign_keys`); indexes for the actual query patterns; JSON stored as text; timestamps in epoch milliseconds like the existing tables.

Stage 1 tables:

| Table | Key columns |
| --- | --- |
| `schema_migrations` | `version` PK, `applied_at` |
| `cloud_connections` | `id` PK, `user_id` FK, `aws_account_id`, `role_arn`, `external_id`, `status` (`pending/active/error/disconnected`), `permission_profile`, `template_version`, `regions_json`, `last_validated_at`, `last_error_code`, `created_at`, `updated_at`. Unique (`user_id`, `aws_account_id`) for active rows |
| `cloud_audit_log` | `id` PK, `user_id`, `connection_id`, `action`, `outcome`, `ip_hash`, `at`. No secrets, no request bodies |

Stage 2 and later tables (designed now, created in the stage that needs them):

| Table | Purpose |
| --- | --- |
| `cloud_scans` | One row per scan: status, phase, counters, requested_by, started/finished, workflow instance id |
| `cloud_scan_stages` | Per (scan, region, collector) collection status |
| `cloud_resources` | Current state per connection: uid, type, region, name, tags_json, config_json, config_hash, first/last seen |
| `cloud_resource_versions` | Changed configurations per scan (uid, scan_id, config_hash, config_json) for drift and history, with retention |
| `cloud_relationships` | from_uid, to_uid, kind, confidence, evidence, scan_id |
| `cloud_findings` | connection, rule_id, rule_version, resource_uid, status, severity, confidence, evidence_json, impact_json, first/last detected, resolved_at |
| `cloud_cost_daily` | connection, date, service, region, usage_type, unblended, amortized, currency, retrieved_at |
| `cloud_recommendations` | finding link, cost component, current/proposed monthly cost, methodology, price source, confidence |
| `cloud_reports` | Generated report metadata (content generated on demand) |

Capacity: D1 has a 10 GB hard limit per database on Workers Paid. With a few KB per resource version and bounded retention (for example the last 10 full scans plus changed versions only), a 10,000-resource account stays in the tens of MB. If growth requires it, the next step is one D1 database per large tenant or moving raw versions to R2; both are documented options, not first-release work.

## 10. API surface (initial)

All under `/api/cloud`, JSON, session cookie, `sameOrigin` on mutations, `authorize(user, connectionId)` on every connection-scoped route, rate limited.

| Method and path | Purpose | Stage |
| --- | --- | --- |
| `POST /connections` | Create pending connection, return ExternalId and template parameters | 1 |
| `GET /connections` | List the user's connections | 1 |
| `GET /connections/:id` | Connection details and status | 1 |
| `POST /connections/:id/validate` | Store role ARN, assume role, verify account | 1 |
| `PATCH /connections/:id` | Rename, change regions | 1 |
| `DELETE /connections/:id` | Disconnect, delete collected data, return stack removal guidance | 1 |
| `GET /template?profile=basic&version=1` | CloudFormation template (YAML) | 1 |
| `POST /connections/:id/scans` | Start scan (idempotency key) | 2 |
| `GET /connections/:id/scans`, `GET /scans/:scanId` | History and live progress (polling) | 2 |
| `POST /scans/:scanId/cancel` | Cancel | 2 |
| `GET /connections/:id/resources`, `/relationships`, `/findings`, `/costs`, `/graph`, `/drift` | Read models, paginated | 2 to 9 |
| `POST /connections/:id/advisor` | Grounded AI question | 10 |

## 11. Frontend

- Route group `/cloud/*` under `AppLayout` with a session guard (redirect to sign-in when `/api/me` has no user, and a clear message when accounts are disabled).
- Pages follow the mission list (Overview, Accounts, Discovery/Scans, Cost, Security, Performance, Reliability, Architecture, Well-Architected, Changes, Advisor, Reports) and are added stage by stage; a page appears in navigation only when its backend exists. No placeholder dashboards.
- Strings in a new `cloud` group in `src/localization/ar.ts`, with Arabic number and date formatting helpers.
- Clarity is not loaded, or the page is fully masked, on `/cloud/*` (see PROJECT_AUDIT D9).

## 12. Testing approach (summary)

Detailed in `IMPLEMENTATION_ROADMAP.md` section 4. Pure engines get unit tests with deterministic fixtures; Worker routes and D1 get integration tests on the Workers runtime with mocked AWS endpoints; Playwright covers user journeys against `wrangler dev`. Live AWS validation is a separate, explicitly reported activity that needs a test AWS account.

## 13. Open decisions requiring owner approval

1. Workers Paid plan for the production Cloudflare account (needed from Stage 2).
2. A Sahaba-owned AWS account for the platform principal, and option A or B for platform identity (needed to finish Stage 1 live validation).
3. A separate AWS test account to run live end-to-end validation (no production customer data).
4. Adding dev dependencies for testing (Vitest, Cloudflare Workers test pool, Playwright) and runtime dependencies for AWS access (SDK v3 clients or `aws4fetch` + XML parser).
5. How the public repository and the legacy repository are reconciled before any of this is deployed.

## 14. As built (2026-12-24)

- Pure engines in `src/cloud/`: `model.ts`, `rules/` (117 rules), `engine.ts` (rule runner, savings aggregation, scoring), `analytics.ts` (metric statistics, cost summaries, anomalies, naive forecast), `pricing.ts`, `architecture.ts` (graph, comparison), `toBuilder.ts` (builder conversion), `assessment.ts` (DR, Well-Architected), `drift.ts`.
- Worker side in `worker/cloud/`: `router.ts` (`/api/cloud/*`), `connections.ts`, `aws.ts` (credential chain and clients), `permissions.ts` (profiles and template), `collectors/` (27 collectors), `sensitive.ts` (response scrubbing and persistence guard), `instrument.ts` (step metrics), `inventory.ts` (set-based persistence via `json_each`, drift, reconciliation), `telemetry.ts` (CloudWatch, Cost Explorer), `analysis.ts` (findings lifecycle, snapshots), `scan.ts` (step runner), `workflow.ts` (Cloudflare Workflow adapter), `advisor.ts`, `migrations.ts`, `core.ts`.
- Persistence writes hundreds of rows per statement through one JSON parameter, which keeps each step under D1 limits (100 bound parameters, queries per invocation).
- A collector stage that fails or is partial never deletes inventory; removals are only recorded for stages that fully succeeded. Reconciliation uses one set-based predicate, so it costs a constant number of D1 queries.
- Rules that conclude from the absence of something (no CloudTrail, not in AWS Backup, no alarm, not referenced by a route table) require the type to be complete: collected with no failed or truncated stage. Otherwise they return `insufficient_data`.
- CloudTrail is a global collector (shadow trails from the home region), so a multi-region trail is found whatever regions are scanned.
- Savings: one estimate per cost component; low-confidence estimates are reported as `potentialMonthlyUsd` and never added to the headline total; EC2 and RDS dollar estimates are produced only for Linux on-demand shared-tenancy instances and MySQL/PostgreSQL/MariaDB engines.
- Retention: the latest 50 scans per connection and 180 days of change events are kept.
- The first scan is a baseline and records no change events.
- API routes added beyond the initial list: `/overview`, `/rules`, `/architecture/snapshots`, `/architecture/compare`, `/wa`, `/dr`, `/report`, `/advisor`, `/api/cloud/status`.
- Snapshots kept per connection: 30 of each kind (`security_score`, `wa`, `architecture`, `dr`).

## 15. Hardening (2026-12-24)

### Idempotency

Workflow steps can be retried, and a scan can in principle be executed again. Every write is therefore idempotent:

| Data | Mechanism |
| --- | --- |
| Resources | Upsert on `(connection_id, uid)`. A retried stage finds equal hashes and records no second change. |
| Change events | `UNIQUE (connection_id, scan_id, uid, change_kind)` with `INSERT OR IGNORE` (migration 5 also removes earlier duplicates). |
| Findings | `UNIQUE (connection_id, rule_id, resource_uid)` upsert. Finding events use `UNIQUE (finding_id, scan_id, event)` with `INSERT OR IGNORE`. |
| Snapshots | `UNIQUE (connection_id, scan_id, kind)`; a retried analysis replaces its own snapshot. |
| Stages and progress | `INSERT OR REPLACE` on `(scan_id, region, collector)`. `collectors_done` and `collectors_failed` are recomputed from the stage table instead of incremented. |
| Scan status | `finish()` only moves a scan out of `queued` or `running`, so a retried or late step can never overwrite `cancelled`, `failed` or `succeeded`. The plan step accepts `running`, so a retried plan continues the same scan. |
| Workflow instance | The instance id is the scan id, so a scan cannot be started twice. If creation fails, the scan is marked `failed` (`scans_unavailable`). |
| Step metrics | `INSERT OR REPLACE` on `(scan_id, step)`; the last attempt wins. |
| Reports | Generated on demand and never stored. Each export writes one audit-log row by design. |

Tests run whole scans with every step executed twice, and with every step failing once after its side effects. They assert identical row counts, statuses and progress, plus zero duplicates.

### Cancellation

1. `POST /api/cloud/scans/:id/cancel` sets `cancel_requested`, terminates the Workflow instance when a binding exists, and marks the scan `cancelled` immediately.
2. **Between steps:** every step checks the flag first and returns without work. The runner then stops scheduling steps (inline mode) or no further step is scheduled (terminated Workflow).
3. **During an AWS request:** a running collector polls the flag every 5 s (`CLOUD_CANCEL_POLL_MS`). When it flips, the step's request budget refuses new requests and aborts in-flight ones through an `AbortSignal`. A request that has already finished returns normally. The collector then persists nothing, and the stage is recorded as `skipped` with `cancelled`.
4. **When the Workflow is terminated in the middle of a step,** that step's in-progress code is abandoned. Because each step writes its data in one atomic D1 batch, the stage is either fully written or not written at all.
5. **Data left behind:** stages that completed before the cancellation stay. Their resources and change events are real observations, and the next scan treats them normally. Reconciliation, analysis, findings, scores and snapshots do not run for a cancelled scan, so the dashboards keep showing the last completed analysis.

Verified: unit and integration tests in all three cases, plus one cancellation in the local Workflows runtime (wrangler dev). In that run the scan stopped during its second collector, no further stage ran, and no snapshot was written. Not verified on Cloudflare.

### Step instrumentation

Every step records `duration_ms`, `aws_requests` (HTTP attempts including retries), `d1_queries`, `max_param_bytes` and `result_bytes` in `cloud_step_metrics`, and logs a `scan_step` event. This gives production the same measurements as the load harness (LOAD_TEST_RESULTS.md).
