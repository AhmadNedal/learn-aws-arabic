# Sahaba Cloud Intelligence: Production-Readiness Audit

Date: 2026-12-24. Scope: every file under `worker/cloud/`, `src/cloud/`, `src/pages/cloud/`, `src/components/cloud/`, `src/services/cloudApi.ts`, the Worker entry point, `wrangler.jsonc`, tests and documentation. Nothing was committed, pushed or deployed. No real AWS account, real Cloudflare account or real AI model was used.

## 1. Verdict

The implementation is functionally complete and passes all local checks. It is **not yet production-ready**: no live validation has happened, and the Cloudflare plan limits have not been measured. Both need owner action. The audit found no open Critical code defects. It found and fixed 25 defects, 6 of them High.

## 2. Defects found and fixed in this audit

| # | Severity | Area | Defect | Fix | Test |
| --- | --- | --- | --- | --- | --- |
| 1 | High | IAM template | `apigateway:GET` on `*` also allows reading API key values and exported API definitions | Scoped to `/restapis`, `/restapis/*/stages`, `/apis`, `/apis/*/stages`; explicit Deny on API keys, exports, domain names | audit, connections |
| 2 | High | AWS errors | `AuthFailure`, `InvalidClientTokenId` and `UnrecognizedClientException` were treated as "region disabled", so credential failures became skipped stages and a scan could end `succeeded` without data | Only `OptInRequired` means disabled; a scan whose stages all skipped now fails with `no_data_collected` | audit |
| 3 | High | Cloudflare limits | No bound on AWS requests per step (S3 alone could make about 1,500 calls), risking the Worker subrequest limit | Per-step request budget counted per HTTP attempt (`CLOUD_REQUEST_BUDGET`, default 900), reported as `request_budget` | audit |
| 4 | High | Cloudflare limits | Reconciliation ran about 2 D1 queries per stage (could exceed the per-invocation query limit with many regions) | One set-based predicate (constant query count) | inventory, scan |
| 5 | High | Accuracy | Silent caps (EFS, API Gateway, ACM, KMS, SNS, EventBridge, Step Functions, ECS services, EKS node groups, Backup coverage) dropped resources without marking the stage partial; partial data then looked complete | `capped()` helper marks the stage partial with a warning for every cap | audit |
| 6 | High | Accuracy | Rules that conclude from absence (no CloudTrail, not backed up, no alarm, no route, no targets, not a DLQ) ran on incomplete data and produced false positives | New `completeTypes` (no failed or truncated stage); such rules return `insufficient_data` otherwise | audit |
| 7 | Medium | Accuracy | Security group truncation to 100 rules / 50 CIDRs could drop a `0.0.0.0/0` entry (false negative) | Internet-wide rules and CIDRs are kept first | audit |
| 8 | Medium | Accuracy | Multi-region CloudTrail with a home region outside the scanned regions was not found (false "no CloudTrail" critical) | CloudTrail is now a global collector using shadow trails | audit |
| 9 | Medium | Accuracy | Account-level S3 Block Public Access ignored (false positives on every bucket) | Collected with S3 Control; rule uses account OR bucket; unknown gives `needs_review` | audit |
| 10 | Medium | Accuracy | Users who are admins through a group were not detected | IAM groups collected; `hasAdminAccess` includes group policies | audit |
| 11 | Medium | Accuracy | An all-protocol open rule produced four findings (SSH, RDP, DB ports, all traffic) | Port rules ignore all-protocol entries | audit |
| 12 | Medium | Accuracy | Static Lambda deprecated-runtime list and a fixed EKS `< 1.30` threshold become wrong over time | Dated tables evaluated against the scan time; review within 90 days of deprecation | audit |
| 13 | Medium | Cost | Spot, Windows, dedicated-tenancy instances and Oracle / SQL Server databases were priced with Linux on-demand MySQL prices | No dollar estimate for those; Aurora estimates marked low confidence | audit |
| 14 | Medium | Cost | Upper-bound and unvalidated estimates (old snapshots, Graviton, arm64) were summed into the headline savings | Low-confidence savings reported separately as potential savings | audit, engine |
| 15 | Medium | Cost | Cost Explorer totals included credits and refunds | `RECORD_TYPE` Credit / Refund filtered out | mocked |
| 16 | Medium | Credentials | Customer session cache keyed only by connection: after re-validating with another role, the old role's credentials could be reused for up to 15 minutes | Keyed by connection, role ARN and ExternalId; refresh margin raised to 4 minutes (above the collector timeout) | audit |
| 17 | Medium | Cloudflare limits | No inventory bound per connection (memory risk in analysis and the architecture endpoint) | `CLOUD_MAX_RESOURCES` (default 20000), reported as `inventory_limit` | audit |
| 18 | Medium | D1 growth | Scans and change events grew without limit | Keep 50 scans per connection and 180 days of changes | scan |
| 19 | Low | Accuracy | gp2-to-gp3 rule counted every non-gp2 volume as "passed", inflating scores | Not applicable for non-gp2 | audit |
| 20 | Low | Accuracy | The log bucket itself was asked to enable access logging | Not applicable for log targets | audit |
| 21 | Low | Accuracy | "Rules evaluated" counted rules with no data | Counts only rules with a real verdict; data gaps reported separately | engine |
| 22 | Low | Credentials | Platform key was sent with an empty session token | Omitted | audit |
| 23 | Low | Abuse | Report export had no rate limit | 30 per hour per user | — |
| 24 | Low | Payload | DR snapshot lists were unbounded | Capped (200 per AZ, 1000 data stores) | — |
| 25 | Low | Privacy | The advisor did not tell users that summarized findings go to the AI provider | Arabic notice on the advisor page | — |

## 3. Remaining issues (prioritized)

### Critical (blocks production)

1. **No live validation.** No scan has run against a real AWS account, and nothing has been deployed to Cloudflare. ExternalId rejection, real API response shapes, Cost Explorer and CloudWatch are verified only with mocks or moto.

### High

1. **Cloudflare limits are measured locally only.** See LOAD_TEST_RESULTS.md. Workers Free is not viable. Memory sets the default inventory cap of 5,000. CPU accounting on Cloudflare has not been measured.

### Resolved by the hardening (2026-12-24)

- Environment variable exposure: secret-bearing APIs are opt-in (`workload` profile) and explicitly denied otherwise; responses are scrubbed on receipt; a persistence guard is in place; covered by a canary test. Residual exposure exists only with the opt-in profile.
- Duplicate change events on retries: unique constraints and idempotent writes; tested with repeated and failing steps.
- Cancellation: the Workflow instance is terminated and in-flight AWS requests are aborted; documented semantics.

### Medium

1. Reference prices are a static us-east-1 snapshot. Savings Plans and Reserved Instances are not considered (stated in every estimate).
2. The runtime-deprecation and EKS support tables need periodic maintenance.
3. Without the `workload` profile, Lambda, ECS task definitions and Step Functions are absent from inventory, architecture and their rules (reported as `unsupported`).
4. Lambda async destinations and composite or metric-math alarms are not collected. Possible false positives in `rel.lambda.async_dlq` (needs review, low) and `ops.alarms.missing` (low).
5. Advisor references are validated, but its free text can still be inaccurate. The UI says so.

### Low

1. `rate_limits` rows are never pruned (pre-existing defect D6).
2. The main JavaScript bundle grew because the Arabic rule texts live in `ar.ts`.
3. Default VPC flow logs and bucket lifecycle checks are noisy (informational or review severity).
4. The template version stayed `1` although its permissions changed. This is safe only because no customer has deployed it.

## 4. Requirement check

| Requirement | Status |
| --- | --- |
| AWS SDK v3, temporary credentials only, no long-lived customer keys, nothing sent to the browser | Met |
| Read-only, least privilege, no destructive or remediation calls | Met (API Gateway scope fixed) |
| No fabricated results | Met: findings carry evidence; missing data gives `insufficient_data` or `unsupported`; estimates state source and assumptions |
| No cross-user access | Met: every handler query goes through a connection owned by the user; scans are joined to owned connections; 15-route isolation test |
| English code and documentation, Arabic RTL UI, text in `ar.ts` | Met |
| No commits, pushes or deployments | Met |

## 5. Verification classes

- **Verified locally in the real runtime:** Worker in `workerd` (wrangler dev), local D1, the local Workflows runtime, the real AWS SDK over HTTP to moto, and the Chromium UI journey.
- **Emulator-tested only:** collector response parsing against moto, which does not enforce IAM, trust policies or ExternalId.
- **Mocked only:** ExternalId rejection, account mismatch, Cost Explorer, CloudWatch metrics, S3 account-level Block Public Access, IAM groups, throttling and partial failures, request budget, advisor calls.
- **Unverified in production:** everything on real AWS, real Cloudflare and the real AI model.
