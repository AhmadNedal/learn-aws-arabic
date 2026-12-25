# Sahaba Cloud Intelligence: Platform Setup (owner action)

These steps are for the Sahaba owner. They were **not** executed. IAM users and roles have no AWS charge; Cost Explorer requests in customer accounts are billed to those customers.

## 1. Platform identity in a Sahaba-owned AWS account

Create two resources in a dedicated AWS account (not a customer account):

1. IAM role `SahabaScanBroker`, trusted only by the platform IAM user below, with this inline policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Action": "sts:AssumeRole", "Resource": "arn:aws:iam::*:role/SahabaCloudIntelligenceReadOnly" }]
}
```

2. IAM user `sahaba-platform` with no console access and only `sts:AssumeRole` on `arn:aws:iam::<SAHABA_ACCOUNT_ID>:role/SahabaScanBroker`. Create one access key for it.

The access key can only assume the broker role, and the broker role can only assume roles named `SahabaCloudIntelligenceReadOnly` whose trust policy names the broker and whose ExternalId matches. Rotate the key every 90 days.

## 2. Cloudflare secrets

```bash
npx wrangler secret put SAHABA_AWS_ACCESS_KEY_ID
npx wrangler secret put SAHABA_AWS_SECRET_ACCESS_KEY
npx wrangler secret put SAHABA_BROKER_ROLE_ARN   # arn:aws:iam::<SAHABA_ACCOUNT_ID>:role/SahabaScanBroker
```

`ANTHROPIC_API_KEY` (already used by the platform) enables the advisor.

## 3. Worker configuration (already in wrangler.jsonc, review before deploying)

- `compatibility_flags: ["nodejs_compat"]` for the AWS SDK.
- `alias` for `@aws-sdk/xml-builder` (see TESTING.md).
- `workflows` binding `SCAN_WORKFLOW` with class `ScanWorkflow`.

Workflows limits depend on the Cloudflare plan. Each collector runs as its own step, and each step parses AWS XML/JSON responses and writes to D1. The Workers Free plan (10 ms CPU per step, 50 subrequests per Workflow instance) is not sufficient for real accounts (confirmed by the first live scan; SYSTEM_ARCHITECTURE.md section 17); plan on Workers Paid and validate the actual limits of the account before announcing the feature.

Optional variables:

- `CLOUD_REQUEST_BUDGET` (default 900): maximum AWS HTTP requests, retries included, per collector step. Keep it below the plan's subrequest limit. A step that reaches it is recorded as `partial` or `failed` with the error code `request_budget`.
- `CLOUD_MAX_RESOURCES` (default 5000): maximum stored resources per connection. Beyond it, stages are recorded as `partial` with `inventory_limit`. Persistence and analysis are now bounded, and a 20,000-resource scan fits a 96 MB old-space cap in Node.js (LOAD_TEST_RESULTS.md). The default stays conservative until memory on Cloudflare is observed: an isolate's 128 MB is shared by every request it serves. Raise it only after the pilot shows no `exceededMemory` outcomes.
- `CLOUD_CANCEL_POLL_MS` (default 5000): how often a running collector checks for cancellation.
- `CLOUD_FANOUT` (default on): each collect stage runs in its own Workflow instance, because Cloudflare limits subrequests per Workflow instance (50 on Workers Free, 10,000 by default on Paid). Set `false` to run all stages in the scan's instance.
- Per-step measurements (duration, AWS request accounting, D1 queries, D1 rows read and written, payload sizes, executions) are stored in `cloud_step_metrics`, logged as `scan_step`, and returned by `GET /api/cloud/scans/:id` (`requests`, `steps`). Each finished scan also logs one `scan_requests` summary. Review them after the first live scans; `scripts/cloudflare-validation.ts` collects them.
- `CLOUD_MAX_ACTIVE_SCANS` (default 25): platform-wide maximum of queued and running scans. A start request beyond it returns 503 `platform_busy`.
- `SAHABA_ADMIN_EMAILS` (optional, comma separated, not a secret): e-mails of operators who can open `/cloud/admin`, the aggregate platform metrics page (scan success rate, durations, failing stages and the failed AWS call, request volume, D1 usage, Cost Explorer calls). It shows counts only, no user, connection or account identifiers. Unset means nobody can open it; the API answers 404.
- Each finished scan carries a verification (`GET /api/cloud/scans/:id`, field `verification`), shown on the scans page: complete stages, regions refused as a whole (every stage denied, usually an organization SCP that denies regions), no platform limits, every recorded AWS call is a read (Describe, List, Get, Lookup, plus STS AssumeRole), throttling, duration, and evidence on every open finding.
- Never set `CLOUD_INLINE_SCANS`, `CLOUD_AWS_ENDPOINT`, `CLOUD_ALLOW_ENDPOINT_OVERRIDE` or `CLOUD_EMULATOR_SKIP_EXTERNAL_ID_PROBE` in production.

## 4. The optional `workload` profile

Lambda functions, ECS task definitions and Step Functions are inventoried only if the customer selects the `workload` profile in the wizard, because their APIs return environment variables and definitions (SECURITY_ARCHITECTURE.md section 7). For the first live test, start **without** it, then repeat with it on a test account whose functions hold no real secrets.

## 5. First live validation

Follow PILOT_CHECKLIST.md: preconditions, 14 scenarios each with its automated pre-check, the measurements to record with
`scripts/cloudflare-validation.ts` and `wrangler tail`, read-only verification queries, and stop conditions. At the end, delete the
stack and confirm the next scan fails cleanly and marks the connection as `error`.

## Public beta

- Every Cloud Intelligence page shows a beta notice and a feedback button. Feedback (`POST /api/cloud/feedback`, 10 per user per hour) stores the category (wrong finding, bug, idea, other), an optional 1 to 5 rating, the message (up to 2,000 characters), the page path and, if it belongs to the sender, the connection id. The operator reads it on `/cloud/admin`; the sender's e-mail is shown only if they ticked the contact box. Feedback is deleted with the user's account.
- `/cloud/data` explains what Sahaba reads, never reads, stores and how to revoke access. Its list of allowed and denied actions comes from `GET /api/cloud/permissions`, which is built from the same code as the role template, so it cannot drift from it.

