# Sahaba Cloud Intelligence: Implementation Roadmap

Status: Stage 0 complete (documents only). No Cloud Intelligence code exists yet. This roadmap refines the mission's stages after the repository audit; deviations are listed in section 6.

---

## 1. Feature support matrix

Legend: Implemented and tested / Implemented, not fully verified / Partial / Planned / Unsupported.

| Capability | Status |
| --- | --- |
| Project audit and architecture documents | Implemented (documents) |
| AWS connection (cross-account role, ExternalId) | Planned (Stage 1) |
| Resource discovery | Planned (Stage 2) |
| Rule engine and findings | Planned (Stage 3) |
| Cost intelligence | Planned (Stage 4) |
| Security auditor | Planned (Stage 5) |
| Performance and reliability | Planned (Stage 6) |
| Architecture discovery | Planned (Stage 7) |
| Well-Architected assessment (real accounts) | Planned (Stage 8) |
| Scan-to-scan drift | Planned (Stage 9) |
| Terraform/CloudFormation state drift | Unsupported (needs desired-state evaluation) |
| AI Cloud Advisor | Planned (Stage 10) |
| Reports (PDF/JSON) | Planned (Stage 11) |
| Automatic remediation | Unsupported by design (read-only product) |

## 2. Prioritized technical plan

Priority is driven by dependency order and by risk: the riskiest unknowns (runtime fit of AWS clients, D1 migrations, Workflows) are proven first with small vertical slices.

### Stage 1: Foundation and secure connection

Prerequisites: approval for test dependencies; a Sahaba-owned AWS account and a separate AWS test account for live validation (code and mocked tests do not need them).

1. Test infrastructure: Vitest for pure modules; Workers-runtime integration tests (Cloudflare's Vitest pool with Miniflare D1); `npm test` script. Add `wrangler` as a dev dependency for `wrangler dev` and tests.
2. Versioned D1 migration runner inside `ensureSchema` (`schema_migrations` table, ordered migrations, idempotent), keeping the existing "tables appear on first request" behaviour. Migration 1 = the existing tables unchanged.
3. `src/cloud/model` Zod schemas: connection, ARN, ExternalId, error codes.
4. `worker/cloud/` module: router for `/api/cloud/*`, `authorize()`, redacting logger, AWS error mapping.
5. `AwsTransport` spike (SDK v3 with `nodejs_compat` versus `aws4fetch`): measure bundle size, cold start, CPU per call; record the decision.
6. `PlatformCredentialSource` interface; option A implementation first, behind the interface.
7. Connection API: create, list, get, validate (AssumeRole + GetCallerIdentity + account match), update regions, disconnect.
8. CloudFormation templates (`basic` profile, version 1) served from `/api/cloud/template`, plus `IAM_PERMISSIONS.md` and a consistency test between templates and collectors.
9. Audit log, rate limits, account-deletion cascade.
10. UI: `/cloud/accounts` (list, connect wizard with template link, ARN entry, validation result, disconnect with stack removal steps), session guard, `cloud` strings in `ar.ts`, navigation entry, Clarity exclusion on `/cloud/*`.
11. Tests: unit (ARN parsing, ExternalId generation, error mapping), integration (every route, D1 persistence), security (cross-user access on every route, invalid ExternalId, malformed ARN, oversized body, SQL injection strings, secret leakage in logs and responses), E2E (connect wizard against mocked AWS).

Acceptance: as in the mission, plus measured `AwsTransport` decision recorded. Live validation is reported as pending until a test AWS account is provided.

### Stage 2: Discovery (first collector set)

Requires the Workers Paid plan (Workflows CPU and steps, D1 writes).

First collectors, chosen because they unlock the most rules and the architecture graph:

| Collector | APIs |
| --- | --- |
| Regions | `ec2:DescribeRegions` |
| Networking | `ec2:DescribeVpcs`, `DescribeSubnets`, `DescribeRouteTables`, `DescribeInternetGateways`, `DescribeNatGateways`, `DescribeSecurityGroups`, `DescribeAddresses` |
| Compute | `ec2:DescribeInstances`, `ec2:DescribeVolumes`, `autoscaling:DescribeAutoScalingGroups`, `lambda:ListFunctions` |
| Load balancing | `elasticloadbalancing:DescribeLoadBalancers`, `DescribeTargetGroups`, `DescribeTargetHealth`, `DescribeListeners` |
| Data | `rds:DescribeDBInstances`, `rds:DescribeDBClusters`, `dynamodb:ListTables` + `DescribeTable` |
| Storage | `s3:ListAllMyBuckets` + per-bucket location, public access block, encryption, versioning |
| Messaging | `sqs:ListQueues` + `GetQueueAttributes`, `sns:ListTopics` + `ListSubscriptions` |

Work items: `ScanWorkflow`, scan and stage tables, normalizers per type with fixtures recorded from real responses (scrubbed), pagination tests, throttling and partial-failure tests, scan progress API and UI, scan history, resource browser.

### Stage 3: Analysis framework

Rule framework, finding model and history, deduplication, evidence model, severity criteria document, and an initial rule set (about 15 rules across security, cost, reliability) built only on Stage 2 collectors, for example: security group open to `0.0.0.0/0` on admin ports, RDS publicly accessible, unencrypted EBS volume, S3 public access block disabled, unattached EBS volume, unassociated Elastic IP, single-AZ RDS in production-tagged resources (needs_review), Lambda without dead-letter configuration on async sources (needs_review).

### Stages 4 to 12

Follow the mission. Ordering notes:

- Stage 4 (cost) depends on the owner accepting that Cost Explorer calls are billed to the connected account at $0.01 per paginated request; collection is opt-in.
- Stage 7 (architecture) starts by extracting the type-to-service mapping and zone grouping from `src/services/iacImport.ts` into a shared module, with the existing IaC import tests (to be written first) protecting the refactor.
- Stage 10 (advisor) reuses the existing Anthropic call pattern and adds reference validation (every cited finding or number must exist in context).

## 3. Risk register

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Workers Free plan cannot run scans | Certain on Free | Blocks Stage 2+ | Owner approval for Workers Paid before Stage 2 |
| AWS SDK v3 too large or slow on Workers | Medium | Rework of client layer | `AwsTransport` interface and Stage 1 spike with measurements |
| No XML parser in Workers | Certain if not using SDK v3 | Parsing bugs | Prefer SDK v3; otherwise a vetted parser with fixture tests per API |
| D1 10 GB limit for large tenants | Low initially | Storage ceiling | Retention policy, changed-versions-only history, per-tenant DB option |
| Customer-billed APIs surprise users | Medium | Trust | Opt-in, visible request budget, daily caching |
| Prompt injection through tags | Medium | Misleading answers | Data delimiting, output reference validation, no AI tools |
| Clarity capturing infrastructure data | Certain today on all pages | Privacy breach | Exclude `/cloud/*` in Stage 1 |
| Two repositories diverge | High | Deploying stale code | Owner decision before first deployment |
| Platform credential compromise | Low | High | Narrow platform permissions, ExternalId still required, OIDC option, rotation runbook |

## 4. Testing strategy

| Layer | Tooling | What is covered |
| --- | --- | --- |
| Unit | Vitest (Node) | Schemas, ARN and ExternalId handling, normalizers (fixture in, normalized out), each rule (passed, failed, insufficient_data cases), cost and savings math, aggregation without double counting, drift, graph generation, AI response validation |
| Integration | Vitest on the Workers runtime (Miniflare D1, mocked AWS over `fetch`) | Every API route, authorization, migrations, persistence, Workflow steps, partial failures, retries, account deletion cascade |
| Security | Same runners, dedicated suite | Cross-user access on every route, invalid ExternalId, expired credentials, malformed input, SQL injection strings, log and response secret scanning, prompt-injection fixtures |
| End-to-end | Playwright against `wrangler dev` with mocked AWS | The 14-step journey in the mission, Arabic RTL layout checks |
| Live validation | Manual runbook in a dedicated AWS test account | Real AssumeRole and scans; results reported separately and never confused with mocked tests |

Every stage ends with `npm test`, `npm run lint` (no new warnings beyond the 43 recorded in the audit), and `npm run build`.

## 5. Approvals needed (summary)

| # | Decision | Needed by |
| --- | --- | --- |
| 1 | Add dev dependencies: Vitest, Cloudflare Workers Vitest pool, Wrangler, Playwright | Start of Stage 1 |
| 2 | Runtime dependency for AWS access (SDK v3 clients or `aws4fetch` + XML parser), after the spike | Middle of Stage 1 |
| 3 | Sahaba-owned AWS account for the platform principal; option A (broker user) or B (OIDC) | Live validation of Stage 1 |
| 4 | Separate AWS test account | Live validation of Stage 1 and 2 |
| 5 | Workers Paid plan | Start of Stage 2 |
| 6 | Repository and deployment reconciliation | Before any production deployment |

## 6. Deviations from the mission plan

| Mission text | Change | Reason |
| --- | --- | --- |
| Engines under `src/services/cloud-intelligence/` | Engines under `src/cloud/`, Worker code under `worker/cloud/` | Keeps server-safe pure engines separate from browser-only services; matches the existing `worker/` split |
| Investigate Cloudflare Queues for background processing | Cloudflare Workflows as the primary mechanism; Queues optional for multi-account scheduling | Durable steps, retries and step-level persistence fit scans directly |
| Reuse existing cost estimation | Not reused for real accounts | Hardcoded us-east-1 prices with silent fallbacks violate the "never use an unrelated price" rule |
| Store raw configuration evidence | Store whitelisted configuration only | Prevents storing secrets embedded in configuration |
| Multi-region from Stage 2 | Multi-region from Stage 2, global services in one home region | Avoids duplicate global resources |
