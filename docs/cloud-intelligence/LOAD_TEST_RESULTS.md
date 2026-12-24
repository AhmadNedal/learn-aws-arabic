# Sahaba Cloud Intelligence: Load and Stress Test Results

Measured on 2026-12-24. Nothing here ran on Cloudflare or real AWS.

## How the numbers were produced

- Harness: `scripts/cloud-load-test.ts` (`npm run test:load`). It runs the real scan runner, the real collectors and the real AWS SDK v3 over HTTP against moto (`MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005`). Requests pass through a proxy that answers a random 2% of them with HTTP 503 to exercise SDK retries. D1 is the node:sqlite adapter used by the tests.
- Each size is scanned three times: a first scan, a repeat scan (drift path, no changes), and a scan in which every step runs twice, the way a Workflow retry after a failure at the end of a step would.
- Seeded mix per size N: 25% EC2 instances (each also creates a root EBS volume), 20% extra EBS volumes, 20% security groups, 10% subnets. Moto adds about 19 default resources.
- Profiles: basic, security, reliability. The `failed` stage in every run is AWS Backup, which moto does not emulate correctly.
- Raw data: `docs/cloud-intelligence/load-test-results.json`.
- Cross-check in the real runtime: the 1,000-resource seed was also scanned through `wrangler dev` (workerd, local D1, local Workflows). It produced the same resource, finding, AWS-request and D1-query counts (1,019 resources, 2,160 findings, 50 AWS requests, 168 D1 queries). The slowest step took 418 ms (`collect:us-east-1:ec2-compute`), and the whole scan took 1,141 ms.

Node.js wall time includes moto response time and is **not** Cloudflare CPU time. Heap figures are Node.js V8 measurements, sampled every 25 ms. They are noisy, but the trend is what matters.

## Results

| Size | Run | Status | Stored resources | Findings | Scan wall ms | Slowest step | AWS requests (counted) | HTTP requests (proxy) | Injected 503s | D1 queries (total) | D1 queries (max step) | Largest bound parameter | Largest step result | Largest snapshot | AWS response bytes | Peak heap growth | Duplicate rows |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | first | partial | 119 | 225 | 500 | collect:us-east-1:ec2-compute 92 ms | 52 | 54 | 2 | 156 | 15 | 113 KB | 1,336 B | 8 KB | 0.1 MB | 8.6 MB | 0 |
| 100 | repeat | partial | 119 | 225 | 424 | collect:us-east-1:ec2-compute 89 ms | 52 | 53 | 2 | 161 | 14 | 113 KB | 1,335 B | 8 KB | 0.1 MB | 4.3 MB | 0 |
| 100 | every step run twice | partial | 119 | 225 | 641 | collect:us-east-1:ec2-compute 91 ms | 51 | 101 | 1 | 161 | 14 | 113 KB | 1,335 B | 8 KB | 0.2 MB | 2.5 MB | 0 |
| 1,000 | first | partial | 1,019 | 2,160 | 1,026 | collect:us-east-1:ec2-compute 557 ms | 51 | 53 | 1 | 168 | 26 | 429 KB | 1,336 B | 70 KB | 1.0 MB | 6.8 MB | 0 |
| 1,000 | repeat | partial | 1,019 | 2,160 | 1,098 | collect:us-east-1:ec2-compute 620 ms | 51 | 52 | 1 | 169 | 21 | 429 KB | 1,335 B | 70 KB | 1.0 MB | 4.8 MB | 0 |
| 1,000 | every step run twice | partial | 1,019 | 2,160 | 1,950 | collect:us-east-1:ec2-compute 573 ms | 50 | 100 | 0 | 169 | 21 | 429 KB | 1,335 B | 70 KB | 2.1 MB | 8.2 MB | 0 |
| 5,000 | first | partial | 5,019 | 10,760 | 3,818 | collect:us-east-1:ec2-compute 2,597 ms | 51 | 53 | 1 | 220 | 71 | 435 KB | 1,336 B | 112 KB | 5.1 MB | 30.7 MB | 0 |
| 5,000 | repeat | partial | 5,019 | 10,760 | 4,355 | collect:us-east-1:ec2-compute 3,205 ms | 53 | 54 | 3 | 204 | 49 | 435 KB | 1,335 B | 112 KB | 5.1 MB | 37.3 MB | 0 |
| 5,000 | every step run twice | partial | 5,019 | 10,760 | 6,997 | collect:us-east-1:ec2-compute 2,597 ms | 50 | 101 | 1 | 204 | 49 | 435 KB | 1,335 B | 112 KB | 10.2 MB | 1.5 MB | 0 |
| 20,000 | first | partial | 20,000 | 42,979 | 12,261 | collect:us-east-1:ec2-compute 8,262 ms | 51 | 53 | 1 | 416 | 243 | 448 KB | 1,336 B | 112 KB | 20.3 MB | 139.7 MB | 0 |
| 20,000 | repeat | partial | 20,000 | 42,979 | 12,735 | collect:us-east-1:ec2-compute 8,978 ms | 53 | 54 | 3 | 335 | 157 | 448 KB | 1,335 B | 112 KB | 20.3 MB | 136 MB | 0 |
| 20,000 | every step run twice | partial | 20,000 | 42,979 | 25,003 | collect:us-east-1:ec2-compute 9,074 ms | 52 | 104 | 4 | 335 | 157 | 448 KB | 1,335 B | 112 KB | 40.7 MB | 61.4 MB | 0 |

The 20,000 row used an inventory cap of 20,000 (`--max-resources=20000`). Its 5 `partial` stages are the per-collector cap of 5,000 items and the inventory cap working as designed.

## What the measurements show

1. **Retries work.** Every injected 503 was retried by the SDK and absorbed, and no scan failed because of one. In the "every step run twice" runs the proxy saw twice the HTTP requests, while step metrics, stored rows and duplicates stayed identical (0 duplicate change events and 0 duplicate snapshots in every run).
2. **AWS requests per scan stay roughly constant** (about 50 for one region) as resources grow, because EC2 list APIs page up to 1,000 items. Response volume grows linearly: about 1 MB per 1,000 resources.
3. **D1 queries stay low**: 156–220 per scan up to 5,000 resources. The busiest step (`analyze`) peaks at 71 queries at 5,000 and 243 at 20,000.
4. **Bound parameters stay at or below about 450 KB**, which is under D1's 2 MB value limit, because persistence chunks rows into JSON parameters of at most about 400 KB.
5. **Step results stay at or below about 1.4 KB**, far under the 1 MiB Workflow step-result limit.
6. **Memory is the binding constraint.** Peak heap growth was about 31–37 MB at 5,000 resources and about 136–140 MB at 20,000. The 20,000 figure is above the 128 MB memory of a Workers isolate. **The default inventory cap was therefore lowered from 20,000 to 5,000** (`CLOUD_MAX_RESOURCES`). Raising it needs measurement on the target plan.
7. **The single heaviest step is `collect:<region>:ec2-compute`.** It parsed about 5 MB of responses at 5,000 resources (2.6–3.2 s wall in Node.js) and about 21 MB at 20,000.

## Known platform constraints (documented, not measured)

- Workers Free: 10 ms CPU and 50 subrequests per invocation, with 50 D1 queries per invocation. The busiest step already exceeds 50 D1 queries at 5,000 resources, and parsing megabytes of AWS XML cannot fit in 10 ms of CPU. **Workers Free is not a viable plan for scans.**
- Workers Paid: CPU time is configurable, and subrequest and D1 query limits are higher. The exact limits of the target account must be confirmed. `CLOUD_REQUEST_BUDGET` (default 900) must stay below the subrequest limit.
- Workflows: step-count, step-duration and concurrency limits depend on the plan. One region uses about 28 steps; 24 regions would use about 560.

## Reproducing

```bash
MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005 &
npm run test:load                                    # 100, 1000, 5000
node --experimental-strip-types scripts/cloud-load-test.ts 20000 --max-resources=20000 --out=/tmp/stress.json
```
