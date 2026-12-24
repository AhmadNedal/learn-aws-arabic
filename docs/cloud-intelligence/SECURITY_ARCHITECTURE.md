# Sahaba Cloud Intelligence: Security Architecture

Status: proposed design (Stage 0). Controls listed here are requirements for Stage 1 and later stages; none are implemented yet. Each control has an ID so tests and code reviews can reference it.

---

## 1. Assets

| Asset | Sensitivity | Where it lives |
| --- | --- | --- |
| Customer role ARN and AWS account ID | Confidential (reveals account identity) | D1 `cloud_connections` |
| ExternalId | Confidential (one of two factors needed to assume the role) | D1 `cloud_connections` |
| Temporary AWS credentials | Secret | Worker memory inside one request or one Workflow step only |
| Platform AWS credential or OIDC signing key | Secret, highest impact | Cloudflare secret only |
| Discovered configuration, tags, findings, costs | Confidential (infrastructure map, attack surface) | D1 |
| Sahaba session token | Secret | HttpOnly cookie; SHA-256 hash in D1 |
| Anthropic API key | Secret | Cloudflare secret |

## 2. Trust boundaries

```
[Browser] --(1) HTTPS, session cookie--> [Sahaba Worker] --(2) SigV4--> [AWS STS / AWS APIs in customer account]
                                              |
                                              +--(3)--> [D1]
                                              +--(4)--> [Anthropic API]
                                              +--(5)--> [Microsoft Clarity] (must be excluded from /cloud)
```

1. Browser to Worker: untrusted client. Every input is validated; authorization is server-side.
2. Worker to AWS: the customer account is a separate trust domain. AWS responses (names, tags, descriptions, policies) are untrusted data.
3. Worker to D1: trusted storage, but queries must be parameterized and always scoped by owner.
4. Worker to Anthropic: third party. Only minimized, redacted context is sent.
5. Clarity: third party session recording. Must not receive Cloud Intelligence pages.

## 3. Threat model (STRIDE summary)

| ID | Threat | Mitigation |
| --- | --- | --- |
| T1 | Confused deputy: attacker registers someone else's role ARN in Sahaba | Server-generated, unique, unguessable ExternalId per connection (C2); the victim's role trusts only the ExternalId generated for the victim's own Sahaba connection |
| T2 | Cross-tenant data access by guessing IDs | Random UUID IDs plus mandatory owner check on every query (C10, C11); tests for cross-user access (C30) |
| T3 | Credential leakage through logs, errors, Workflow state, or API responses | Credentials never leave the function that uses them, never returned from Workflow steps, redacted logger, error mapping to codes (C5 to C8) |
| T4 | Platform credential theft gives access to every connected account | Platform principal can only call `sts:AssumeRole`; customer roles still require ExternalId; prefer OIDC option B (no long-lived AWS key); rotation runbook (C4) |
| T5 | Over-privileged customer role (data exfiltration from S3/DynamoDB) | Custom read-only permission profiles listing configuration and metadata APIs only; no `s3:GetObject`, no `dynamodb:GetItem/Query/Scan`, no `secretsmanager:GetSecretValue`, no `ssm:GetParameter*`, no `kms:Decrypt` (C13) |
| T6 | Prompt injection through resource names, tags, descriptions, policy text | Treat as data: length caps, control character stripping, delimiting in prompts, never execute instructions from data, validate AI output with Zod, AI cannot call tools that change state (C24 to C27) |
| T7 | XSS through resource metadata rendered in the UI | React escaping only (no `dangerouslySetInnerHTML` for AWS data), CSP on `/cloud/*` (C20) |
| T8 | CSRF on connection or scan endpoints | Existing `sameOrigin` check on all mutations, `SameSite=Lax` cookie, JSON content type required (C17) |
| T9 | Denial of wallet: abusing scans (customer Cost Explorer and CloudWatch charges, Sahaba Workflow and D1 usage) | Per-user and per-connection rate limits, scan concurrency of 1 per connection, opt-in for billed AWS APIs with a visible request budget (C18, C19) |
| T10 | Stale access after a user disconnects | Disconnect deletes the ExternalId and data, and the UI walks the user through deleting the CloudFormation stack; a disconnected connection can never be assumed again because its ExternalId is gone (C15) |
| T11 | Session hijack gives access to infrastructure data | Existing HttpOnly/Secure cookie; re-authentication required for disconnect and for creating connections is a Stage 11 hardening item (C21) |
| T12 | Sensitive configuration stored in Sahaba (secrets inside Lambda environment, user data, task definitions) | Normalizer whitelists; secret-bearing fields dropped or reduced to presence flags (C22) |
| T13 | Third-party analytics capturing infrastructure data | Clarity disabled or fully masked on `/cloud/*` (C23) |

## 4. Customer IAM role

### 4.1 Trust policy

The customer role trusts exactly one Sahaba platform role and requires the ExternalId:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::<SAHABA_ACCOUNT_ID>:role/SahabaScanBroker" },
      "Action": "sts:AssumeRole",
      "Condition": { "StringEquals": { "sts:ExternalId": "<EXTERNAL_ID>" } }
    }
  ]
}
```

- The principal is a specific role ARN, not the whole Sahaba account root, so other principals in the Sahaba account cannot assume customer roles.
- `MaxSessionDuration` is 3600 seconds (the minimum allowed setting). Sahaba requests 900-second sessions.

### 4.2 Permission profiles (versioned templates)

| Profile | Purpose | Permission families (all read-only) |
| --- | --- | --- |
| `basic` (default) | Inventory and configuration | `ec2:Describe*` (instances, volumes, snapshots owned by self, VPCs, subnets, route tables, gateways, security groups, NACLs, addresses, endpoints, regions), `elasticloadbalancing:Describe*`, `autoscaling:Describe*`, `lambda:List*`/`GetFunctionConfiguration`/`GetPolicy`, `rds:Describe*`, `dynamodb:ListTables`/`DescribeTable`/`DescribeContinuousBackups`, `s3:ListAllMyBuckets`/`GetBucketLocation`/`GetBucketPolicyStatus`/`GetBucketPublicAccessBlock`/`GetEncryptionConfiguration`/`GetBucketVersioning`/`GetLifecycleConfiguration`/`GetBucketTagging`, `sqs:ListQueues`/`GetQueueAttributes`, `sns:ListTopics`/`GetTopicAttributes`/`ListSubscriptions`, `cloudfront:List*`/`Get*Config`, `apigateway:GET`, `route53:List*`, `tag:GetResources`, `sts:GetCallerIdentity` |
| `security` | Security auditor | `iam:Get*`/`List*` for roles, policies, users, access key metadata, account summary, credential report generation and retrieval; `cloudtrail:Describe*`/`GetTrailStatus`/`GetEventSelectors`; `config:Describe*`; `kms:ListKeys`/`DescribeKey`/`GetKeyRotationStatus`; `acm:List*`/`Describe*`; `secretsmanager:ListSecrets` (metadata only); `s3:GetBucketPolicy`/`GetBucketAcl`/`GetBucketLogging` |
| `cost` | Cost intelligence | `ce:GetCostAndUsage`, `ce:GetCostForecast`, `ce:GetDimensionValues`, `ce:GetSavingsPlansUtilization`, `ce:GetReservationUtilization`; `pricing:GetProducts` is called with Sahaba's own credentials, not the customer's |
| `performance` | Metrics | `cloudwatch:GetMetricData`, `cloudwatch:ListMetrics`, `cloudwatch:DescribeAlarms`, `logs:DescribeLogGroups` |
| `reliability` | Backups and recovery | `backup:List*`/`Describe*`, `rds:DescribeDBSnapshots`, `dynamodb:DescribeContinuousBackups` |

Explicitly excluded from every profile: any `Create*`, `Put*`, `Update*`, `Delete*`, `Attach*`, `Modify*`, `Start*`, `Stop*`, `Invoke*`; data-plane reads (`s3:GetObject`, `dynamodb:GetItem/Query/Scan/BatchGetItem`, `secretsmanager:GetSecretValue`, `ssm:GetParameter*`, `kms:Decrypt`, `logs:GetLogEvents`, `logs:FilterLogEvents`, `lambda:GetFunction` which returns a code download URL). AWS managed policies were evaluated and rejected as defaults: `ReadOnlyAccess` also grants reading data in storage services such as S3 buckets and DynamoDB tables. `SecurityAudit` and `ViewOnlyAccess` are closer but broader than needed and change over time outside Sahaba's control.

Each template carries `Metadata.SahabaTemplateVersion` and a parameter for the ExternalId. `IAM_PERMISSIONS.md` (Stage 1) lists every action with the collector or rule that needs it; a test fails if a collector calls an action that no profile grants, or if a profile grants an action no collector uses.

## 5. Controls

### Connection and credentials

| ID | Control |
| --- | --- |
| C1 | Role ARN validated with a strict pattern (`^arn:aws:iam::\d{12}:role/[\w+=,.@/-]{1,512}$`); partitions other than `aws` rejected in the first release |
| C2 | ExternalId generated server-side with `crypto.randomUUID()` (prefix `sahaba-`), unique per connection, never accepted from the client, never reused after disconnect. A unique per-customer, provider-controlled ExternalId is the AWS-recommended defence against the confused deputy problem |
| C3 | After `AssumeRole`, `GetCallerIdentity` must return the same account ID as the role ARN; mismatch marks the connection `error` |
| C4 | Platform principal can only call `sts:AssumeRole` on `arn:aws:iam::*:role/SahabaReadOnly-*`; rotation runbook in `DEPLOYMENT_GUIDE.md`; prefer OIDC (no long-lived AWS key) |
| C5 | Temporary credentials live only in local variables of the function that performs the AWS calls. They are never written to D1, KV, logs, Workflow step results, events or responses |
| C6 | Session duration 900 seconds; each Workflow step assumes the role itself; expiry mid-step triggers a fresh `AssumeRole` |
| C7 | Logger wrapper redacts keys matching `/secret|token|password|credential|authorization|x-amz-security-token/i` and never logs request or response bodies from AWS |
| C8 | AWS errors are mapped to stable codes (`access_denied`, `invalid_external_id`, `role_not_found`, `throttled`, `region_disabled`, ...); raw AWS messages are not returned to the browser |

### Authorization and isolation

| ID | Control |
| --- | --- |
| C10 | Every `/api/cloud` route requires `currentUser()`. Connection-scoped routes load the connection with `WHERE id = ? AND user_id = ?`; not found and not owned both return 404 |
| C11 | All read models (resources, findings, costs, graph, drift, reports) are queried through the owning connection, never by a bare resource or finding ID |
| C12 | IDs are random UUIDs; no sequential IDs are exposed |
| C13 | Least-privilege permission profiles (section 4.2) |

### Lifecycle and retention

| ID | Control |
| --- | --- |
| C14 | Default retention: current resources plus changed versions of the last 10 scans, scan stages 90 days, audit log 1 year (to confirm with owner) |
| C15 | Disconnect: delete ExternalId and all collected data for the connection in one batch, keep a minimal audit record, show stack deletion steps |
| C16 | Account deletion (`DELETE /api/me`) cascades to all Cloud Intelligence tables (foreign keys with `ON DELETE CASCADE` plus an explicit test) |

### API security

| ID | Control |
| --- | --- |
| C17 | Existing `sameOrigin` CSRF check on all mutating routes; JSON bodies validated with Zod; body size limits |
| C18 | Rate limits (existing `rateLimit`): connection validation 10 per hour per user; scans 6 per day per connection and 1 concurrent; advisor questions per hour per user |
| C19 | Billed AWS APIs (Cost Explorer, CloudWatch metrics) are opt-in per connection with an explicit request budget per scan |
| C20 | Security headers for `/cloud/*`: `Content-Security-Policy` (no inline scripts except hashed ones, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` |
| C21 | Re-authentication for disconnect and connection creation (Stage 11) |

### Data handling

| ID | Control |
| --- | --- |
| C22 | Normalizers whitelist configuration fields. Some read-only APIs return secret-bearing values that Sahaba cannot avoid receiving: `lambda:ListFunctions` and `GetFunctionConfiguration` return environment variables, and `ecs:DescribeTaskDefinition` returns container environment values. These values are dropped inside the normalizer, before anything is stored, logged or passed on; only key names or presence flags are kept where a rule needs them. EC2 user data (a separate API) and SSM or Secrets Manager values are never requested |
| C23 | Clarity is not loaded on `/cloud/*` (or the page root carries `data-clarity-mask="true"`); documented in the privacy notice |
| C24 | Strings from AWS are length-capped (names 256, tags 256 per value, descriptions 1,024) and control characters are stripped before storage |
| C25 | AI context is built from engine output (finding IDs, rule IDs, numbers) and redacted metadata; tags and names are passed as quoted data inside a clearly delimited block |
| C26 | AI output is validated with Zod; any referenced finding ID, resource UID or number must exist in the provided context, otherwise the answer is rejected or the reference removed |
| C27 | The AI has no tools that call AWS or change data |

### Audit and incident response

| ID | Control |
| --- | --- |
| C28 | `cloud_audit_log` records connection created, validated, failed validation, regions changed, scan started, scan cancelled, data exported, disconnected, with user ID, connection ID, outcome, time and a salted hash of the IP |
| C29 | Incident runbook: rotate the platform credential or OIDC key; set all connections to `error` until revalidated; notify affected users; customers can revoke instantly by deleting the stack |
| C30 | Security test suite (Stage 1 onward): cross-user access on every route, invalid ExternalId, expired credentials, malformed ARNs, oversized bodies, SQL injection strings in every parameter, secret leakage scan of logs and responses, prompt-injection fixtures in tags |

## 6. Residual risks

- Sahaba stores an infrastructure map of connected accounts. A D1 compromise would reveal configuration and findings (not credentials). D1 data is encrypted at rest by Cloudflare; application-level encryption of evidence is a possible Stage 12 hardening item.
- Users without email verification can still connect accounts, because AWS ownership is proven by the role itself; email-based features (report delivery) must not be added before verification exists.
- Customers can widen the role permissions themselves. Sahaba only calls the actions its collectors need, and validation reports unexpected extra permissions as informational.

## 7. As built (2026-12-24)

- The customer template grants only `Describe*`, `List*`, `Get*` actions derived from the collector registry. `apigateway:GET` is allowed only on `/restapis`, `/restapis/*/stages`, `/apis` and `/apis/*/stages`, and explicitly denied on API keys, exports and domain names, plus an explicit `Deny` on data-plane reads (`s3:GetObject`, DynamoDB item reads, `secretsmanager:GetSecretValue`, SSM parameter reads, `kms:Decrypt`, `lambda:GetFunction`, `sqs:ReceiveMessage`, and others). A test fails if a collector calls an action the template does not grant.
- Customer sessions last 900 seconds, live only in Worker memory, and are never stored or returned.
- Lambda and ECS environment variable values are dropped in the collectors; only counts are kept. Step Functions definitions are reduced to referenced ARNs. IAM access keys are reduced to age and last use.
- Logs pass through a recursive redactor for secret-looking keys, and AWS error messages are never returned to the browser.
- Every connection query is scoped by `user_id`; scans are joined to connections owned by the user. Identifiers must be UUIDs before any query.
- `/cloud` pages are `noindex`, require a signed-in account, are masked for Clarity, and Clarity is not started when the page loads under `/cloud`.
- The endpoint override for emulators is honored only when `CLOUD_ALLOW_ENDPOINT_OVERRIDE` is exactly `true`.
- Security score methodology: each check counts once with its severity weight (critical 10, high 6, medium 3, low 1, informational 0), multiplied by its failure ratio (needs-review counts half). Checks without data or permission are excluded and reported separately.
- No remediation is ever executed automatically.
- Sensitive application metadata (hardening, 2026-12-24). `lambda:ListFunctions`, `ecs:DescribeTaskDefinition` and `states:DescribeStateMachine` return environment variables or definitions, and neither the APIs nor IAM can omit those fields. Deleting the fields after receipt is not treated as sufficient protection on its own, so the design is layered:
  1. **Not requested by default.** These three actions belong only to the opt-in `workload` profile. Without that profile the template adds an explicit `Deny` for them (`DenyWorkloadSecrets`). By default Lambda functions, ECS task definitions and Step Functions are therefore not inventoried, and the related rules report `unsupported`.
  2. **Scrubbed on receipt** when the profile is chosen. Every AWS client wraps `send()` so each parsed response passes through `scrubResponse` (`worker/cloud/sensitive.ts`) before any Sahaba code reads it. It removes Lambda `Environment`, container `environment`, `secrets`, `environmentFiles`, `repositoryCredentials`, API Gateway stage variables, CloudFront origin custom headers, EventBridge target `Input` / `InputTransformer` / `HttpParameters`, EC2 `UserData`, Step Functions `definition` (reduced to the ARNs it references), and SNS e-mail / SMS / HTTP endpoints. Only counts are kept.
  3. **Persistence guard.** `stripForbiddenKeys` removes forbidden key names from every config before it is written to D1, and logs only the count.
  4. **Logs and errors.** Only AWS error names are logged, never messages or raw responses. The logger also redacts keys matching environment, variables, user data and custom headers.
  5. **Downstream copies.** Snapshots, change events, reports and the advisor context are all built from the stored configs, so they inherit steps 2 and 3. A regression test plants a canary secret in every one of these API responses, runs a full scan, and asserts the canary is absent from every D1 table, every log line, every API response, the report and the advisor context.
  6. **Residual exposure (only with the `workload` profile).** The raw HTTP response exists briefly in Worker memory before parsing, and a compromise of the platform principal could call these APIs directly. The wizard shows this warning in Arabic, and customers should keep secrets in Secrets Manager or SSM Parameter Store, which the template denies.
- Customer sessions are cached per isolate keyed by connection, role ARN and ExternalId, and refreshed when less than four minutes remain.
- Every collector step has a request budget (`CLOUD_REQUEST_BUDGET`), and each connection has an inventory cap (`CLOUD_MAX_RESOURCES`, default 5,000 from measured memory use); reaching either is recorded on the stage, never silent.
- The advisor sends summarized findings (resource names, evidence, scores; never credentials) to the AI provider; the UI says so. Only references are validated: free-text answers can still be wrong, which the UI states.
