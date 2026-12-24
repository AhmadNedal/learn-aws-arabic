# Sahaba Cloud Intelligence: Testing

## Commands

| Command | What it runs |
| --- | --- |
| `npm test` | Vitest: unit and mocked-integration tests in `test/` |
| `npm run lint` | oxlint (baseline: 43 warnings, all in pre-existing files) |
| `npm run build` | Type check, Vite build, prerender |
| `npm run test:e2e` | Playwright against a running local stack (below) |

## Results of the last run (2026-12-24, after the hardening)

- Vitest: 7 files, 83 tests, all passed.
- Playwright (Chromium, local stack): 2 tests, both passed.
- Load harness (`npm run test:load`, plus a 20,000-resource stress run): see LOAD_TEST_RESULTS.md.
- 1,000-resource scan and one cancellation through wrangler dev (workerd and the local Workflows runtime): see LOAD_TEST_RESULTS.md and SYSTEM_ARCHITECTURE.md section 15.
- Lint: exit 0, 43 warnings (all in pre-existing files; no new warnings).
- Build: exit 0, 91 prerendered pages.
- `wrangler deploy --dry-run`: bundle built; Worker script about 950 KB gzip; bindings `SCAN_WORKFLOW`, `DB`, `ASSETS`; the browser XML parser is not in the bundle.
- No test ran against real AWS, real Cloudflare or the real Anthropic API.

## Test inventory

- `test/cloud/inventory.test.ts`: migrations, cascade deletes, set-based upserts with 1,200 rows, drift events, removal reconciliation, hostile strings.
- `test/cloud/connections.test.ts`: permission template, connection lifecycle, STS validation paths, malformed ARNs, duplicate accounts, cross-user isolation on 15 routes, invalid JSON, secret leakage in responses and logs.
- `test/cloud/scan.test.ts`: full scan with mocked AWS, insufficient-permission stages, drift and finding resolution, collector failure that must not delete inventory, role that can no longer be assumed, concurrent scans, cancel, cross-user scan access, missing scan runner.
- `test/cloud/engine.test.ts`: rule catalog completeness (Arabic text and docs link for every rule), security rules, pricing, savings aggregation, score methodology, analytics, drift classification, architecture graph, DR.
- `test/cloud/telemetry-advisor.test.ts`: log redaction, CloudWatch metric collection, Cost Explorer collection, caching and failure, advisor reference validation and output validation.
- `test/cloud/audit.test.ts`: regressions for the audit findings: scoped API Gateway permissions, credential-error classification, request budget, item caps marking stages partial, truncation keeping internet-open rules, IAM group admins, global CloudTrail discovery, duplicate all-traffic findings, account-level S3 Block Public Access, log-bucket logging, dated runtime and EKS checks, pricing applicability, completeness requirements, low-confidence savings, all-skipped scans, inventory cap, role re-validation, account deletion cascade, empty session token.
- `test/cloud/hardening.test.ts`: sensitive metadata (template denies without the `workload` profile, response scrubbing, persistence guard, a canary secret planted in Lambda, ECS, API Gateway, CloudFront, EventBridge, Step Functions and SNS responses that must never reach D1, logs, API responses, reports or the advisor context, no secret-bearing calls without the profile); idempotency (whole scans with every step run twice and failing once after side effects, repeated execution of a finished scan); cancellation (during an AWS request, between steps, Workflow termination, Workflow creation failure); step instrumentation.
- `scripts/cloud-load-test.ts`: load and stress harness (real SDK over HTTP against moto, 503 fault injection).
- `e2e/cloud.spec.ts`: signed-out guard; wizard, validation, first scan, findings evidence, resource detail, architecture canvas, assessment, scan stages, printable report.

## Local stack for E2E (no real AWS, no production)

```bash
pip install "moto[server]" boto3
moto_server -p 5005 &
python3 e2e/seed-moto.py
npm run build
npx wrangler dev --local --port 8787 \
  --var SAHABA_AWS_ACCESS_KEY_ID:AKIAFAKEPLATFORM \
  --var SAHABA_AWS_SECRET_ACCESS_KEY:fake-platform-secret-for-local-test \
  --var SAHABA_BROKER_ROLE_ARN:arn:aws:iam::123456789012:role/SahabaScanBroker \
  --var CLOUD_AWS_ENDPOINT:http://127.0.0.1:5005 \
  --var CLOUD_ALLOW_ENDPOINT_OVERRIDE:true
npm run test:e2e
```

`CLOUD_AWS_ENDPOINT` is ignored unless `CLOUD_ALLOW_ENDPOINT_OVERRIDE` is exactly `true`; never set either in production.

## Known emulator limits

- moto does not enforce role trust policies or `sts:ExternalId`, so ExternalId rejection is covered by mocked tests only.
- moto returns an unparsable response for AWS Backup list APIs; the stage is recorded as `failed`, which also exercises partial-scan handling.
- moto creates about 1,365 snapshots owned by the default account; they appear as findings in local runs.
- Cost Explorer and CloudWatch metric data are not available in moto.
- S3 Control builds the hostname `<account-id>.<endpoint>`, which cannot resolve against a local endpoint; the account-level Block Public Access is recorded as unknown locally and covered by mocked tests.

## Bug found by the local runtime test

The AWS SDK browser build of `@aws-sdk/xml-builder` uses `DOMParser`, which Workers do not provide. Mocked tests could not detect this. `wrangler.jsonc` now aliases the package to its runtime-neutral build, and the local run confirmed STS, EC2, S3, IAM and the other XML-based APIs parse correctly in `workerd`.
