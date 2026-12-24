# Sahaba Cloud Intelligence: Implementation Status

Last updated: 2026-12-24 (after the production-readiness audit and the security and scalability hardening; see PRODUCTION_READINESS_AUDIT.md and LOAD_TEST_RESULTS.md). Everything below is uncommitted work in the local working tree. Nothing has been deployed, and no real AWS account was used.

Test levels used in this document:

- **Unit**: pure functions, run with Vitest.
- **Mocked integration**: Worker router, D1 (node:sqlite adapter with foreign keys on) and AWS SDK v3 with `aws-sdk-client-mock`.
- **Local**: the real Worker running in `workerd` through `wrangler dev`, local D1, and the real AWS SDK talking HTTP to the moto AWS emulator. Playwright drives Chromium against it.
- **Live**: real AWS account and real Cloudflare deployment. **None executed.**

| Stage | Feature | Implementation status | Tests | Validation | Remaining work | External blockers |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Versioned D1 migrations, cascade deletes | Completed and Tested | Unit + mocked integration | Local (wrangler dev applied all 4 migrations) | None | None |
| 1 | Connection API (create, list, get, update, disconnect), ExternalId per connection | Completed and Tested | Mocked integration (connection, isolation and audit tests) | Local + Playwright | None | None |
| 1 | CloudFormation template generator (read-only, `apigateway:GET` scoped by resource path, explicit data and API-key deny) | Completed and Tested | Mocked integration | Local (template downloaded through the UI) | Deploy in a real account | Real AWS account |
| 1 | STS chain: platform principal, then broker role, then customer role, then GetCallerIdentity account check | Completed and Tested | Mocked integration | Local against moto (moto does not enforce trust policies or ExternalId) | Live validation of ExternalId rejection | Platform AWS account and secrets |
| 1 | Audit log, rate limits, redacting logger, stable error codes | Completed and Tested | Mocked integration + unit | Local | None | None |
| 1 | Arabic connection wizard, sign-in guard, navigation, Clarity exclusion on /cloud | Completed and Tested | Playwright (local) | Local | None | None |
| 2 | 27 collectors (24 by default; Lambda, ECS task definitions and Step Functions need the opt-in `workload` profile), 53 resource types, normalization, relationships; every item cap marks the stage partial | Completed and Tested | Mocked integration (end-to-end scan, cap and truncation tests) | Local against moto (all collectors except AWS Backup succeeded; AWS Backup failed because moto returns an unparsable response; the S3 account-level Block Public Access call cannot reach moto, so it is recorded as unknown) | Live run in a real account to confirm every API shape | Real AWS account |
| 2 | Scan runner (plan, collect, reconcile, metrics, costs, analyze, finalize), cancel, history, partial failures, request budget per step, inventory cap, retention | Completed and Tested | Mocked integration | Local (scans ran through the `SCAN_WORKFLOW` binding in wrangler dev) | Production limits on the target plan | Cloudflare plan |
| 2 | Cloudflare Workflow adapter (`ScanWorkflow`) | Completed and Tested (local only) | Bundled by `wrangler deploy --dry-run`; executed by the local Workflows runtime in wrangler dev | Local | Production run; retries of a step can duplicate change events (Medium, see audit) | Cloudflare deploy approval; Workers Paid plan recommended |
| 3 | Rule engine with lifecycle (open, resolved, reopened), rule statistics, unsupported / insufficient-data statuses | Completed and Tested | Unit + mocked integration | Local | None | None |
| 3–6 | 117 rules: security 53, reliability 25, cost 16, operations 12, performance 8, sustainability 3; date-aware runtime and EKS checks; absence-based rules require complete data | Completed and Tested | Unit (catalog, audited rules) + mocked integration | Local | Tune thresholds with real data | Real AWS account |
| 4 | Cost Explorer collection (opt-in, capped at 8 requests, 20-hour reuse, credits and refunds excluded), forecast, anomalies, savings without double counting, low-confidence savings reported separately, cap by real spend | Completed and Tested | Unit + mocked integration | Not run locally (moto has no Cost Explorer) | Live validation | Real account with Cost Explorer enabled (billed USD 0.01 per request) |
| 4 | Reference price table for savings estimates | Completed | Unit | n/a | Optional: live AWS Price List API | None |
| 5 | CloudWatch metric summaries (14 days, hourly) for EC2, RDS, Lambda, DynamoDB, SQS, ALB, NAT | Completed and Tested | Mocked integration | Not run locally (moto metric data is empty) | Live validation | Real account |
| 6 | DR scenarios (AZ failure, region readiness, deletion recovery) and security score | Completed and Tested | Unit | Local | None | None |
| 7 | Architecture graph (confirmed / inferred edges, zones, filters), builder conversion, PNG export, Terraform project export, snapshots and comparison | Completed and Tested | Unit + mocked integration + Playwright | Local (screenshot reviewed) | None | None |
| 8 | Well-Architected six-pillar assessment | Completed and Tested | Unit + Playwright | Local | None | None |
| 9 | Drift: change events with categories and changed paths between scans | Completed and Tested | Mocked integration | Local | None | None |
| 10 | AI advisor: summarized context, Zod-validated output, reference validation, rate limit, Arabic answers | Completed and Tested | Unit with mocked fetch | Not run against the real model | Live check of answer quality | `ANTHROPIC_API_KEY` in the target environment |
| 11 | Arabic pages: overview, resources, findings (grouped by rule), costs, architecture, assessment, changes, advisor, scans, settings, report | Completed and Tested | Playwright (main journey) | Local, screenshots reviewed | Advisor and costs pages only rendered without live data | See above |
| 11 | Reports: JSON export, printable report (browser print to PDF) | Completed and Tested | Mocked integration + Playwright | Local | None | None |
| 12 | Lint, type check, build, unit, integration, E2E, documentation | Completed | See TESTING.md | Local | Live validation | See "External validation" |
| H | Sensitive metadata: opt-in `workload` profile, explicit Deny otherwise, response scrubbing, persistence guard | Completed and Tested | Mocked integration (canary test) | Local: scans without the profile make no secret-bearing calls | Live check with the profile on a test account | Real AWS account |
| H | Idempotent steps (unique constraints, recomputed progress, guarded status transitions) | Completed and Tested | Mocked integration (repeated and failing steps) + load harness (0 duplicates) | Local | None | None |
| H | Cancellation (flag, Workflow termination, in-step polling with abort, nothing persisted from a cancelled stage) | Completed and Tested | Mocked integration | Local Workflows runtime (one cancellation) | Cloudflare run | Cloudflare deployment |
| H | Step instrumentation and load / stress harness | Completed and Tested | Load harness at 100, 1,000, 5,000 and 20,000 resources | Node.js + moto; 1,000 also in workerd | Measurements on the target Cloudflare plan | Cloudflare plan |

## External validation still required (owner action)

1. Create the platform identity in a Sahaba-owned AWS account (PLATFORM_SETUP.md) and store the three secrets in Cloudflare.
2. Deploy the role template into a test AWS account and run one full scan.
3. Confirm that a wrong ExternalId is rejected by real STS (moto does not check it).
4. Optionally enable the cost profile on the test account (Cost Explorer requests are billed by AWS).
5. Approve a deployment: the Worker now needs `nodejs_compat`, the `@aws-sdk/xml-builder` alias and the `SCAN_WORKFLOW` binding from `wrangler.jsonc`.
6. Confirm the subrequest and CPU limits of the target Cloudflare plan and set `CLOUD_REQUEST_BUDGET` below the subrequest limit (default 900).

## Verification classes

| Class | Meaning | Examples |
| --- | --- | --- |
| Verified locally in the real runtime | Ran in `workerd` with the real AWS SDK over HTTP | STS chain, EC2, S3, IAM, SQS, DynamoDB, EventBridge, Config, CloudTrail collectors against moto; Workflow execution; D1 migrations; UI journey in Chromium |
| Emulator-tested only | Behavior depends on moto fidelity | Every collector response shape; moto does not enforce trust policies, ExternalId or IAM permissions |
| Mocked only | AWS calls replaced by `aws-sdk-client-mock` | ExternalId rejection, account mismatch, Cost Explorer, CloudWatch metrics, S3 account-level Block Public Access, IAM group admin detection, request budget, response scrubbing of secret-bearing APIs, advisor model calls |
| Measured locally | Real SDK over HTTP to moto, Node.js or workerd | SDK retries under injected 503s, scan duration, AWS requests, D1 queries, payload sizes, heap growth (LOAD_TEST_RESULTS.md) |
| Unverified in production | Not run anywhere real | Real AWS accounts, real Cloudflare limits (CPU, subrequests, memory), real Anthropic answers |
