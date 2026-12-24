# Controlled AWS pilot: checklist

This is the procedure for the first scan of a real AWS account. It is a controlled test, not a production launch. Every scenario
below has an automated pre-check that runs without AWS (mocked SDK clients or a local HTTP server); passing it is required before
the live step, and the live step is what turns "verified with mocks" into "verified against AWS". Nothing in this document has
been executed against AWS or a deployed Worker yet.

Automated pre-checks: `npx vitest run` (all suites). The pilot-specific suite is `test/cloud/pilot.test.ts`; request accounting
over real HTTP is `test/cloud/accounting.test.ts`; IAM and API audit is `test/cloud/permissions-audit.test.ts`; canaries are in
`test/cloud/hardening.test.ts`.

## 0. Preconditions (owner)

| # | Item | How to confirm |
| --- | --- | --- |
| 0.1 | A dedicated, non-production AWS account with no customer data. | AWS Organizations or the account's own console. |
| 0.2 | A non-production Cloudflare environment on Workers Paid: a separate Worker name and a separate D1 database, never the production site. | `wrangler whoami`, dashboard plan page. |
| 0.3 | Platform identity created as in PLATFORM_SETUP.md: platform IAM user allowed only `sts:AssumeRole` on `SahabaScanBroker`; broker role allowed only `sts:AssumeRole` on `arn:aws:iam::*:role/SahabaCloudIntelligenceReadOnly`. | IAM console; `aws iam simulate-principal-policy` for both. |
| 0.4 | Worker secrets set: `SAHABA_AWS_ACCESS_KEY_ID`, `SAHABA_AWS_SECRET_ACCESS_KEY`, `SAHABA_BROKER_ROLE_ARN`. `CLOUD_AWS_ENDPOINT` and `CLOUD_ALLOW_ENDPOINT_OVERRIDE` are not set. | `wrangler secret list`; dashboard variables. |
| 0.5 | Plan limits read from the account, not assumed: CPU limit per invocation (`limits.cpu_ms`), subrequests per invocation, D1 queries per invocation, Workflows steps per instance. | Dashboard and the current Cloudflare limits pages; record the values in LOAD_TEST_RESULTS.md. |
| 0.6 | Workers Logs on (`observability.enabled` is already true in wrangler.jsonc). Check the included log volume of the plan. | Dashboard, Workers Logs. |
| 0.7 | First pilot uses the profiles `basic`, `security`, `reliability` only. Not `workload` (secret-bearing APIs), not `cost` (Cost Explorer bills USD 0.01 per request), not `performance` (CloudWatch GetMetricData is billed per metric). | Connection wizard selection. |
| 0.8 | Owner decision recorded on the secret-bearing APIs that are enabled by default (API Gateway stages, CloudFront distributions, EventBridge targets; see AWS_API_INVENTORY.md). | PRODUCTION_READINESS_AUDIT.md. |

## 1. Scenarios

Each live step lists what to record. "Accounting" means the `requests` and `steps` objects of `GET /api/cloud/scans/:id`, which
come from `cloud_step_metrics`.

| # | Scenario | Live step | Expected | Pre-check (automated, mocked) |
| --- | --- | --- | --- | --- |
| 1 | Valid ExternalId | Deploy the generated template, paste the role ARN, validate, scan. | Validation 200; the role's CloudTrail shows `AssumeRole` from the broker with the connection's ExternalId and a 900 s session. | pilot: valid ExternalId; connections: validates a role |
| 2 | Invalid ExternalId | Edit the role trust policy to another ExternalId, then validate and scan. Restore afterwards. | Validation 400 `assume_role_denied`; scan `failed` with `assume_role_denied`; connection status `error`; no AWS message text in the API response. | pilot: invalid ExternalId; connections: rejects a wrong ExternalId |
| 3 | Missing permissions | Add an inline Deny for `ec2:DescribeSecurityGroups` to the role, scan, then remove it. | Stage `ec2-network` `insufficient_permission`; scan `partial`; previously stored security groups kept; no `removed` change events. | pilot: missing permissions |
| 4 | Partial regional failure | Scan two regions with a Deny on one of them (condition `aws:RequestedRegion`). | That region's stages `insufficient_permission` or `failed`; the other region `succeeded`; scan `partial`; the denied region keeps its inventory. | pilot: partial regional failure |
| 5 | AWS throttling | Not forced live. Observe `throttled` and `retries` in accounting on every pilot scan. | Throttled attempts are retried by the SDK and counted; a stage fails only when retries are exhausted. | accounting: throttled attempt; pilot: AWS throttling after SDK retries |
| 6 | Retry exhaustion | Not forced live. | Four attempts, then the stage fails with the error name. | accounting: retry exhaustion; accounting: request budget |
| 7 | Pagination | Optional: create more security groups than one page (free resources; owner decision). Otherwise check `paginatedOperations` on large lists. | All pages collected; a stage that hits the page cap is `partial`, never silently complete. | pilot: pagination; accounting: follow-up pages |
| 8 | Cancellation during collection | Start a scan, cancel within 2 s. | Status `cancelled` at once; the running stage `skipped`/`cancelled`; no snapshots; no further step metrics after the running step. Record cancellation latency. | hardening: stops a collector during an AWS request |
| 9 | Cancellation during persistence | Not reliably timed live. | The stage being written completes; the scan stops at the next step; no analysis. | pilot: cancellation during persistence |
| 10 | Repeated workflow execution | Not forced live (Workflows retries steps on failure). Check `executions` > 1 in accounting if it happens. | Same results; no duplicate changes, snapshots or events; every execution's HTTP requests counted. | hardening: identical results when every step runs twice; pilot: repeated workflow execution |
| 11 | Concurrent scan attempts | Send two start requests at once (two terminals). | One 202, one 409 `scan_in_progress`; one active scan row. | pilot: concurrent scan attempts |
| 12 | Sensitive-data canaries | In the test account, place a unique canary string in: an API Gateway stage variable, an EventBridge target Input, an SNS e-mail subscription, a CloudFront origin custom header (all free to create; owner decision). Scan. Then search for the canary in: an export of the test D1 database (`wrangler d1 export`), Workers Logs, the report export, every API page. | The canary appears nowhere. Counts (for example `customHeaderCount`) are present. | hardening: never stores, logs, reports or sends a secret; permissions-audit: scrubbed keys |
| 13 | Account isolation | Two Sahaba users connect the same AWS account; a third user has none. | Each user sees only their own connection; 404 on every other user's scan, resources, findings and scan list; deleting one connection leaves the other intact. | pilot: account isolation; connections: returns 404 for every route on another user connection |
| 14 | Scan history consistency | Run three scans, changing one security group between them. | `collectorsDone` = `collectorsTotal` = stage rows; `resourceCount` equals stored rows; `findingCount` equals open findings of that scan; exactly one `modified` change for the edited group; accounting `steps` equals step-metric rows. | pilot: scan history consistency |

## 2. Measurements to record

Run `scripts/cloudflare-validation.ts` against the test environment (see the header of the script), with a session cookie in
`SAHABA_SESSION` and the connection ID of the pilot connection, and `--cancel-after=1500` for scenario 8. During the run capture
`wrangler tail <test-worker-name> --format json > tail.jsonl` and pass `--tail-file=tail.jsonl` afterwards for CPU and wall time
per invocation (tail is read-only and free). Optionally pass `CF_API_TOKEN` (Analytics read only), `CF_ACCOUNT_ID` and `--script`.

Record, per scan: wall-clock duration; per-step duration; CPU time per invocation (tail); AWS HTTP requests split into STS and
service, retries, throttled, errors; D1 queries and rows read and written per step (from D1's own meta); stage failure rate;
cancellation latency; Worker outcomes (`exceededCpu`, `exceededMemory`) from tail. Memory is not observable per invocation on
Cloudflare; an `exceededMemory` outcome is the signal. Compare with LOAD_TEST_RESULTS.md and add a "Verified on actual Cloudflare"
and "Verified against actual AWS" section there.

## 3. Read-only verification queries (test D1 database)

```sql
-- One row per step and scan; executions > 1 means a Workflow retry or replay.
SELECT step, executions, http_attempts, total_http_attempts, retries, throttled, d1_queries, rows_read, rows_written, duration_ms FROM cloud_step_metrics WHERE scan_id = ?;
-- Duplicates must be zero.
SELECT COUNT(*) FROM (SELECT 1 FROM cloud_changes GROUP BY connection_id, scan_id, uid, change_kind HAVING COUNT(*) > 1);
SELECT COUNT(*) FROM (SELECT 1 FROM cloud_finding_events GROUP BY finding_id, scan_id, event HAVING COUNT(*) > 1);
-- At most one active scan per connection.
SELECT connection_id, COUNT(*) FROM cloud_scans WHERE status IN ('queued', 'running') GROUP BY connection_id HAVING COUNT(*) > 1;
```

## 4. Stop conditions

Stop the pilot and disconnect (delete the CloudFormation stack) if any of these happen: a canary appears anywhere; any write or
data-plane call appears in the test account's CloudTrail for the Sahaba role; a scan of one user's connection shows another user's
data; an invocation ends with `exceededCpu` or `exceededMemory`; the accounting totals disagree with CloudTrail's count of calls
made by the Sahaba role session.
