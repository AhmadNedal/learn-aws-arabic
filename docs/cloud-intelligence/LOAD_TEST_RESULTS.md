# Sahaba Cloud Intelligence: Load, Stress and Runtime Results

Measured on 2026-12-24, before and after the pre-pilot hardening. "Before" is commit 3b69c2e, run from a separate worktree with
the same harness. "After" is the current working tree. Raw data: `docs/cloud-intelligence/load-test-results.json`.

| Where | Status |
| --- | --- |
| Verified with Moto (Node.js harness, real SDK v3 over HTTP) | Everything in sections 2 to 4 |
| Verified with workerd (wrangler dev, local D1, local Workflows) | Section 5 |
| Verified on actual Cloudflare | **Nothing.** Section 6 gives the procedure. |
| Verified against actual AWS | **Nothing.** See PILOT_CHECKLIST.md. |

## 1. Method

- **Harness.** `scripts/cloud-load-test.ts` (`npm run test:load`) runs the real scan runner, the real collectors and the real AWS
  SDK v3 over HTTP against moto (`MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005`). D1 is the node:sqlite adapter.
- **Proxy.** Every request passes through a proxy that injects faults deterministically (seeded PRNG, `--seed=1`): HTTP 503 on 2%
  of requests and HTTP 429 with a protocol-appropriate throttling body on 1%. It classifies every request it forwards (STS or
  service, operation, status) so it can be reconciled with the application's accounting.
- **Seed.** For size N: 25% EC2 instances, one per reservation (each with a root volume), 20% extra EBS volumes, 20% security
  groups and 10% subnets; moto adds about 19 default resources. Profiles: basic, security, reliability. The single `failed` stage
  in every run is AWS Backup, which moto does not emulate. Moto ignores `MaxResults` for `DescribeVolumes` and pages
  `DescribeInstances` by reservation, so some pages are larger than on AWS. That overstates per-page memory relative to AWS.
- **Runs per size.** A first scan, a repeat scan (the drift path, no changes), and a scan in which every step runs twice, the way
  a Workflow retry after a failure at the end of a step would. At 20,000, the first two only, with `--max-resources=25000`.
- **Memory.** Two different measurements:
  - **Per-step heap growth (sampled).** The heap is collected before each step (`--expose-gc`) and sampled every 5 ms while the
    step runs. This includes garbage that V8 has not collected yet, so it overstates live memory. Synchronous stretches cannot be
    sampled mid-way, so it can also miss a peak.
  - **Hard heap cap (conservative).** The whole process runs with `--max-old-space-size=N`. It either completes or dies out of
    memory. In Node.js, loading the Worker modules alone takes about 67 MB of heap. N minus 67 MB is therefore roughly what the
    scan itself can use. The workerd isolate's baseline is different and has not been measured.
- **Time.** Node.js wall time includes moto's response time. It is **not** Cloudflare CPU time.

## 2. Memory: before and after (Node.js + moto)

Largest sampled heap growth of single steps, in MB. Sizes are the seeded size; stored resources were 119, 1,019, 5,000 (capped by
the default `CLOUD_MAX_RESOURCES`) and 20,019.

| Size | Run | analyze before | analyze after | ec2-compute before | ec2-compute after | ec2-network before | ec2-network after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | first | 2.2 | 1.9 | 8.3 | 8.4 | 6.2 | 6.2 |
| 1,000 | first | 15.3 | 12.2 | 16.1 | 17.4 | 13.1 | 13.0 |
| 1,000 | repeat | 15.2 | 12.1 | 17.2 | 16.0 | 13.0 | 12.3 |
| 5,000 | first | 34.8 | 17.2 | 30.5 | 29.4 | 16.1 | 16.2 |
| 5,000 | repeat | 31.6 | 15.7 | 40.5 | 29.8 | 15.7 | 16.8 |
| 20,000 | first | **184.3** | **28.6** | 75.0 | 48.5 | 43.1 | 34.7 |
| 20,000 | repeat | **144.7** | **33.4** | 69.1 | 94.3 | 36.1 | 28.3 |

In the runs where every step ran twice, the figure covers both executions (5,000 after: analyze 28.6, ec2-compute 45.3).

Hard heap cap, 20,000-resource seed, two scans, faults off:

| `--max-old-space-size` | Before | After |
| --- | --- | --- |
| 64 MB | out of memory | out of memory (while loading modules) |
| 72, 80 MB | not run | out of memory |
| 88 MB | not run | out of memory |
| 96 MB | out of memory | **completed** |
| 128 MB | out of memory | completed |
| 160 MB | out of memory | not run |
| 192 MB | completed | completed |

The cap results are the conservative comparison:

- Before, the scan needed more than 160 MB of old space, so it worked with more than about 93 MB above the module baseline.
- After, 96 MB is enough, so it works with less than about 29 MB above the baseline.

The 20,000 repeat scan's sampled 94 MB in `ec2-compute` is collectable garbage, not live memory: the same scan completes under
the 96 MB cap.

What changed (details in SYSTEM_ARCHITECTURE.md section 16):

- **Analysis.**
  - Rule results are streamed into accumulators.
  - Existing findings are never loaded as a whole, and the finding lifecycle is resolved in SQL per chunk.
  - Writes go out in chunks of at most 1,000 findings or about 400 KB.
  - Inventory is read in pages.
- **Collection.** SDK pages are normalized one at a time, every EC2 network list sets `MaxResults`, and persistence and removal
  reconciliation work in 500-row chunks.

**Still materialized:**

- The analysis holds the whole stored inventory once, because rules look across resources.
- Each collector's normalized output accumulates for its region.

The analysis is therefore not streaming over the inventory, and memory still grows linearly with it. The slope is much lower than
before.

## 3. Requests, D1 and payloads (Node.js + moto, after)

| Size | Run | Scan wall ms | HTTP requests (proxy) | HTTP requests (accounting, all executions) | Injected 503 / 429 | Logical operations | STS requests | Retries | D1 queries | D1 max per step | analyze ms / D1 queries | Largest bound value | Largest snapshot | Duplicate rows |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | first | 1,932 | 53 | 53 | 1 / 0 | 53 | 4 | 1 | 159 | 17 | n/a | 113 KB | 8 KB | 0 |
| 100 | repeat | 1,813 | 51 | 51 | 0 / 0 | 52 | 2 | 0 | 165 | 17 | n/a | 113 KB | 8 KB | 0 |
| 100 | every step twice | 7,261 | 105 | 105 | 3 / 2 | 50 | 2 | 0 | 165 | 17 | 12 / 17 | 113 KB | 8 KB | 0 |
| 1,000 | first | 4,793 | 56 | 56 | 2 / 2 | 53 | 3 | 4 | 170 | 27 | 63 / 27 | 372 KB | 72 KB | 0 |
| 1,000 | repeat | 2,548 | 54 | 54 | 3 / 0 | 52 | 2 | 3 | 177 | 27 | 64 / 27 | 372 KB | 72 KB | 0 |
| 1,000 | every step twice | 3,593 | 103 | 103 | 3 / 0 | 50 | 2 | 1 | 177 | 27 | 56 / 27 | 372 KB | 72 KB | 0 |
| 5,000 | first | 5,800 | 53 | 53 | 0 / 0 | 54 | 3 | 0 | 216 | 70 | 389 / 70 | 432 KB | 121 KB | 0 |
| 5,000 | repeat | 5,756 | 53 | 53 | 1 / 0 | 53 | 2 | 1 | 227 | 70 | 332 / 70 | 432 KB | 121 KB | 0 |
| 5,000 | every step twice | 10,938 | 104 | 104 | 1 / 1 | 51 | 2 | 1 | 227 | 70 | 292 / 70 | 432 KB | 121 KB | 0 |
| 20,000 | first | 19,234 | 57 | 57 | 1 / 0 | 57 | 4 | 1 | 439 | 232 | 2,075 / 232 | 432 KB | 139 KB | 0 |
| 20,000 | repeat | 19,640 | 57 | 57 | 1 / 1 | 56 | 2 | 2 | 485 | 232 | 1,702 / 232 | 432 KB | 139 KB | 0 |

How to read these columns:

- Retries, STS and logical operations describe the last execution of each step.
- In the "every step twice" runs, the first executions' requests appear only in the all-executions HTTP column. That column equals
  the proxy's count in every run.
- 4 STS requests on a cold first scan means 3 calls (broker `AssumeRole`, customer `AssumeRole`, `GetCallerIdentity`) plus one
  retried attempt.

For comparison, before the hardening, at 20,000:

- analyze took 1,485 ms with 244 D1 queries (first scan) and 157 (repeat).
- The largest bound value was 448 KB.

At 5,000 before:

- analyze made 71 D1 queries on the first scan and 49 on the repeat.
- The scan made 211 D1 queries in total.

After, the analysis makes slightly fewer queries on a first scan and more on a repeat (chunked lifecycle writes). At 20,000 it
also took longer in Node.js.

### Request accounting: the earlier 102 vs 52 discrepancy

The earlier report compared the proxy's 102 requests with the 52 the application counted, in the run where every step was executed
twice. The missing requests came from three places:

1. **Repeated executions.** The proxy counted both executions of each step, but `cloud_step_metrics` kept only the last one
   (`INSERT OR REPLACE`). About 50 requests.
2. **STS.** The broker `AssumeRole`, customer `AssumeRole` and `GetCallerIdentity` were made outside any request budget and never
   counted. 3 requests on a cold scan, 2 when the broker session is cached.
3. **Logical operations without HTTP.** One S3 Control operation fails to build its URL in the emulator (account-ID host prefix),
   so it was counted but never sent. In the current numbers this is why logical operations exceed HTTP requests by one.

The application now records each of these separately:

- logical operations, follow-up pages, STS operations and STS HTTP attempts;
- HTTP attempts and retries;
- throttled, server-error, client-error and network-error attempts;
- cancelled requests;
- per-operation counts;
- executions of each step.

The all-executions HTTP total is accumulated across executions, failed ones included. The 404s in every run are two moto APIs
that are not implemented; they count as client errors and are not retried. Instrumentation adds no AWS requests. It adds one D1
statement per step execution and one summary query per scan. `test/cloud/accounting.test.ts` checks each class against a local
HTTP server using the real SDK retry loop.

## 4. What the measurements show

1. **Retries work and are counted.** Every injected 503 and 429 was retried by the SDK; none failed a scan. Classification matched
   the injection: injected 503s were counted as server errors and injected 429s as throttled, plus their retries.
2. **AWS requests per region stay roughly constant** (51 to 57) while resources grow. Response volume grows linearly, about
   1 MB per 1,000 resources.
3. **Bound values stay at or below about 432 KB**, below the D1 per-value limit (2,000,000 bytes on the current D1 limits page).
4. **D1 queries per step stay below the 1,000-per-invocation limit of Workers Paid.** The maximum was 232, in the analysis at
   20,000 resources.
5. **Step results stay at or below about 1.4 KB**, far below the 1 MiB Workflow step-result limit.
6. **Zero duplicates** (change events, snapshots) in every run, including repeated step executions.

## 5. workerd (wrangler dev, local D1, local Workflows)

Run with `scripts/cloudflare-validation.ts` against wrangler dev and moto, seeded like section 1. Scans ran through the
`SCAN_WORKFLOW` binding. D1 rows read and written come from local D1's own result meta. RSS is the whole workerd process (code,
all isolates, local D1), sampled every 500 ms. It is not a per-isolate figure.

| Seed | Status | Resources | Findings | Scan wall ms | Steps | Max step ms | analyze ms / D1 queries | HTTP requests (STS + service) | Logical operations | D1 queries | D1 rows read / written | Stage failure rate | workerd RSS peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | partial | 1,019 | 2,160 | 2,491 | 28 | 634 (ec2-compute) | 250 / 27 | 51 (2 + 49) | 52 | 170 | 23,031 / 25,501 | 0.042 (Backup) | 98.6 MB |
| 5,000 | partial | 5,000 | 10,729 | 6,347 | 28 | 4,158 (ec2-compute) | 834 / 70 | 52 (2 + 50) | 53 | 220 | 107,093 / 124,977 | 0.042 (Backup) | 100.7 MB |
| 5,000 (before) | partial | 5,000 | 10,729 | 4,449 | 28 | 2,458 (ec2-compute) | 530 / 71 | 51 (budget count) | n/a | 213 | not recorded | n/a | n/a |

Notes on these runs:

- Only 2 STS requests per scan, because the broker session was cached from the connection validation in the same local isolate.
- Repeat runs of the 5,000 seed varied: `ec2-compute` took 2.8 s and then 4.2 s on the same seed (machine and emulator variance).
- The analysis reads about 6 D1 rows per finding at 5,000 resources (65,068 in one step), because the finding lifecycle is resolved
  with joins.

Cancellation, requested while the second collector was running:

| Seed | Cancel requested after | Status seen as cancelled | Steps recorded after the cancel | Collectors done | Snapshots |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 655 ms | within 599 ms (500 ms polling) | none | 1 of 24 | none |
| 5,000 | 1,676 ms | within 577 ms (500 ms polling) | none | 1 of 24 | none |

The in-flight step was terminated with the Workflow instance and recorded nothing. No error appeared in the wrangler log.

**Not measurable locally:**

- CPU time. Neither workerd's local observability data nor the API exposes it.
- Per-isolate memory.

## 6. Cloudflare runtime: procedure (not executed)

1. Deploy to a non-production Worker on Workers Paid with its own D1 database. This is an owner action and needs approval.
2. Capture `wrangler tail <worker> --format json > tail.jsonl` during the scans. Tail events carry CPU time and wall time per
   invocation at the top level, and outcomes such as `exceededCpu` or `exceededMemory`.
3. Run `node --experimental-strip-types scripts/cloudflare-validation.ts --base=<test URL> --connection=<id> --cancel-after=1500 --tail-file=tail.jsonl`
   with `SAHABA_SESSION` set to a session cookie. Optionally add `CF_API_TOKEN` (Analytics read), `CF_ACCOUNT_ID` and `--script`
   for GraphQL CPU-time quantiles (`workersInvocationsAdaptive`). The script reports:
   - wall-clock time and per-step duration;
   - AWS HTTP requests (STS and service), retries, throttling and errors;
   - D1 queries and rows read and written;
   - stage failure rate;
   - cancellation latency;
   - CPU time from tail.
4. Record the results here under "Verified on actual Cloudflare", next to the plan's limits as read from the account.

Memory is not reported per invocation on Cloudflare. The signal is an `exceededMemory` outcome. The 128 MB limit is per isolate,
and an isolate can serve several requests or steps at once, so per-step memory must leave headroom.

## 7. Platform constraints (from Cloudflare documentation, not measured)

- **Workers Free is not viable.** It allows 10 ms of CPU and 50 D1 queries per invocation. The analysis step alone makes 70 D1
  queries at 5,000 resources.
- **Workers Paid:**
  - CPU defaults to 30 s per invocation, configurable to 5 minutes.
  - D1 allows 1,000 queries per invocation.
  - Memory is 128 MB per isolate.
  - `CLOUD_REQUEST_BUDGET` (default 900 per step) must stay below the plan's subrequest limit, confirmed on the account.
- **Workflows:**
  - Subrequests are limited per Workflow instance: 50 on Free, 10,000 by default on Paid. The first live scan hit the Free limit after about 50 requests; scans now give each collect stage its own instance (SYSTEM_ARCHITECTURE.md section 17).
  - One region uses about 28 steps, and 24 regions about 560. The default limit is 10,000 steps per instance.
  - Each step's CPU limit is the Worker's.
  - Step results are limited to 1 MiB.
- **D1** will reject query results above 50 MB from November 2026. Inventory reads are now paged, 1,000 rows per page.

## 8. Reproducing

```bash
MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005 &
npm run test:load                                                         # 100, 1000, 5000 (3 scans each)
node --expose-gc --experimental-strip-types scripts/cloud-load-test.ts 20000 --scans=2 --max-resources=25000 --out=/tmp/stress.json
# Heap caps: seed once, then reuse the seed
node --experimental-strip-types scripts/cloud-load-test.ts 20000 --seed-only
node --max-old-space-size=96 --expose-gc --experimental-strip-types scripts/cloud-load-test.ts 20000 --scans=2 --skip-seed --max-resources=25000 --fault=0 --throttle=0
# workerd: start wrangler dev as in TESTING.md, then
node --experimental-strip-types scripts/cloud-load-test.ts 5000 --seed-only
node --experimental-strip-types scripts/cloudflare-validation.ts --register --role-arn=arn:aws:iam::123456789012:role/SahabaCloudIntelligenceReadOnly --cancel-after=1200 --pid=$(pgrep -f "workerd serve" | head -1)
```

For "before" numbers, run the same harness from a worktree of commit 3b69c2e (`git worktree add /tmp/baseline 3b69c2e`, then copy
`scripts/cloud-load-test.ts` into it).
