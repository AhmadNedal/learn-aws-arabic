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

Workflows limits depend on the Cloudflare plan. Each collector runs as its own step, and each step parses AWS XML/JSON responses and writes to D1. The Workers Free plan (10 ms CPU, 50 subrequests per invocation) is not expected to be sufficient; plan on Workers Paid and validate the actual limits of the account before announcing the feature.

Optional variables:

- `CLOUD_REQUEST_BUDGET` (default 900): maximum AWS HTTP requests, retries included, per collector step. Keep it below the plan's subrequest limit. A step that reaches it is recorded as `partial` or `failed` with the error code `request_budget`.
- `CLOUD_MAX_RESOURCES` (default 5000): maximum stored resources per connection. Beyond it, stages are recorded as `partial` with `inventory_limit`. The default comes from measured memory use (LOAD_TEST_RESULTS.md); raise it only after measuring on the target plan.
- `CLOUD_CANCEL_POLL_MS` (default 5000): how often a running collector checks for cancellation.
- Per-step measurements are stored in `cloud_step_metrics` and logged as `scan_step`. Review them after the first live scans.
- Never set `CLOUD_INLINE_SCANS`, `CLOUD_AWS_ENDPOINT` or `CLOUD_ALLOW_ENDPOINT_OVERRIDE` in production.

## 4. The optional `workload` profile

Lambda functions, ECS task definitions and Step Functions are inventoried only if the customer selects the `workload` profile in the wizard, because their APIs return environment variables and definitions (SECURITY_ARCHITECTURE.md section 7). For the first live test, start **without** it, then repeat with it on a test account whose functions hold no real secrets.

## 5. First live validation

1. In a test AWS account, create a connection in `/cloud`, download the template and deploy it.
2. Validate the role, choose one region, start a scan. Check the scan stages for `request_budget` or CPU-limit errors.
3. Change the ExternalId in the stack (or use the template from another connection) and confirm validation fails with `assume_role_denied`.
4. Delete the stack and confirm the next scan fails cleanly and marks the connection as `error`.
