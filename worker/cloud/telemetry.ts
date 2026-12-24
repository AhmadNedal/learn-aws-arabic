/**
 * CloudWatch metric summaries and Cost Explorer cost collection.
 * Both are opt-in per connection. Cost Explorer requests are billed to the customer (USD 0.01 each),
 * so collection is capped per scan and reused for 20 hours.
 */
import { CloudWatchClient, GetMetricDataCommand, type MetricDataQuery } from '@aws-sdk/client-cloudwatch'
import { CostExplorerClient, GetCostAndUsageCommand, GetCostForecastCommand } from '@aws-sdk/client-cost-explorer'
import { summarizePoints } from '../../src/cloud/analytics.ts'
import type { CostDay } from '../../src/cloud/model.ts'
import type { D1Database } from '../db.ts'
import type { CollectorContext } from './collectors/common.ts'
import { awsErrorName, classifyAwsError, log } from './core.ts'
import type { StoredResource } from './inventory.ts'

export const METRIC_DAYS = 14
const PERIOD = 3600
const MAX_PER_TYPE = 200
const QUERIES_PER_CALL = 250

interface MetricSpec {
  namespace: string
  metric: string
  stat: 'Average' | 'Sum' | 'Maximum'
  key?: string
  dims: (r: StoredResource) => { Name: string; Value: string }[] | null
}

const albDim = (r: StoredResource) => {
  const m = /:loadbalancer\/(.+)$/.exec(r.arn ?? r.nativeId)
  return m ? [{ Name: 'LoadBalancer', Value: m[1] }] : null
}

export const METRIC_SPECS: Record<string, MetricSpec[]> = {
  'ec2.instance': [{ namespace: 'AWS/EC2', metric: 'CPUUtilization', stat: 'Average', dims: (r) => (r.config.state === 'running' ? [{ Name: 'InstanceId', Value: r.nativeId }] : null) }],
  'rds.instance': [
    { namespace: 'AWS/RDS', metric: 'CPUUtilization', stat: 'Average', dims: (r) => [{ Name: 'DBInstanceIdentifier', Value: r.nativeId }] },
    { namespace: 'AWS/RDS', metric: 'DatabaseConnections', stat: 'Maximum', dims: (r) => [{ Name: 'DBInstanceIdentifier', Value: r.nativeId }] },
    { namespace: 'AWS/RDS', metric: 'FreeStorageSpace', stat: 'Average', dims: (r) => [{ Name: 'DBInstanceIdentifier', Value: r.nativeId }] },
  ],
  'lambda.function': [
    { namespace: 'AWS/Lambda', metric: 'Invocations', stat: 'Sum', dims: (r) => [{ Name: 'FunctionName', Value: r.nativeId }] },
    { namespace: 'AWS/Lambda', metric: 'Errors', stat: 'Sum', dims: (r) => [{ Name: 'FunctionName', Value: r.nativeId }] },
    { namespace: 'AWS/Lambda', metric: 'Throttles', stat: 'Sum', dims: (r) => [{ Name: 'FunctionName', Value: r.nativeId }] },
    { namespace: 'AWS/Lambda', metric: 'Duration', stat: 'Average', dims: (r) => [{ Name: 'FunctionName', Value: r.nativeId }] },
    { namespace: 'AWS/Lambda', metric: 'Duration', stat: 'Maximum', key: 'DurationMax', dims: (r) => [{ Name: 'FunctionName', Value: r.nativeId }] },
  ],
  'dynamodb.table': [
    { namespace: 'AWS/DynamoDB', metric: 'ConsumedReadCapacityUnits', stat: 'Sum', dims: (r) => [{ Name: 'TableName', Value: r.nativeId }] },
    { namespace: 'AWS/DynamoDB', metric: 'ConsumedWriteCapacityUnits', stat: 'Sum', dims: (r) => [{ Name: 'TableName', Value: r.nativeId }] },
    { namespace: 'AWS/DynamoDB', metric: 'ReadThrottleEvents', stat: 'Sum', dims: (r) => [{ Name: 'TableName', Value: r.nativeId }] },
    { namespace: 'AWS/DynamoDB', metric: 'WriteThrottleEvents', stat: 'Sum', dims: (r) => [{ Name: 'TableName', Value: r.nativeId }] },
  ],
  'sqs.queue': [{ namespace: 'AWS/SQS', metric: 'ApproximateAgeOfOldestMessage', stat: 'Maximum', dims: (r) => [{ Name: 'QueueName', Value: r.nativeId }] }],
  'elb.load_balancer': [
    { namespace: 'AWS/ApplicationELB', metric: 'RequestCount', stat: 'Sum', dims: (r) => (r.config.lbType === 'application' ? albDim(r) : null) },
    { namespace: 'AWS/ApplicationELB', metric: 'HTTPCode_Target_5XX_Count', stat: 'Sum', dims: (r) => (r.config.lbType === 'application' ? albDim(r) : null) },
    { namespace: 'AWS/ApplicationELB', metric: 'TargetResponseTime', stat: 'Average', dims: (r) => (r.config.lbType === 'application' ? albDim(r) : null) },
  ],
  'ec2.nat_gateway': [{ namespace: 'AWS/NATGateway', metric: 'BytesOutToDestination', stat: 'Sum', dims: (r) => [{ Name: 'NatGatewayId', Value: r.nativeId }] }],
}

export const METRIC_ACTIONS = ['cloudwatch:GetMetricData']

/** Collects hourly metric data for one region and stores summaries. Returns the number of summaries stored. */
/** Resource types that have metric definitions; the metrics step reads only these. */
export const METRIC_TYPES = Object.keys(METRIC_SPECS)

export async function collectMetrics(db: D1Database, connectionId: string, ctx: CollectorContext, resources: StoredResource[], now = Date.now()) {
  const queries: { q: MetricDataQuery; uid: string; key: string; stat: string }[] = []
  for (const [type, specs] of Object.entries(METRIC_SPECS)) {
    const list = resources.filter((r) => r.type === type && r.region === ctx.region).slice(0, MAX_PER_TYPE)
    for (const r of list) {
      for (const s of specs) {
        const dims = s.dims(r)
        if (!dims) continue
        const id = `m${queries.length}`
        queries.push({
          uid: r.uid,
          key: s.key ?? s.metric,
          stat: s.stat,
          q: { Id: id, MetricStat: { Metric: { Namespace: s.namespace, MetricName: s.metric, Dimensions: dims }, Period: PERIOD, Stat: s.stat }, ReturnData: true },
        })
      }
    }
  }
  if (!queries.length) return { stored: 0, errors: 0 }
  const cw = ctx.client(CloudWatchClient)
  const start = new Date(now - METRIC_DAYS * 86_400_000)
  const end = new Date(now)
  const series = new Map<string, { t: number; v: number }[]>()
  let errors = 0
  for (let i = 0; i < queries.length; i += QUERIES_PER_CALL) {
    const batch = queries.slice(i, i + QUERIES_PER_CALL)
    let NextToken: string | undefined
    let pages = 0
    try {
      do {
        const r = await cw.send(new GetMetricDataCommand({ MetricDataQueries: batch.map((b) => b.q), StartTime: start, EndTime: end, NextToken, ScanBy: 'TimestampAscending' }))
        for (const res of r.MetricDataResults ?? []) {
          const arr = series.get(res.Id!) ?? []
          ;(res.Timestamps ?? []).forEach((ts, idx) => arr.push({ t: new Date(ts).getTime(), v: res.Values?.[idx] ?? 0 }))
          series.set(res.Id!, arr)
        }
        NextToken = r.NextToken
        pages++
      } while (NextToken && pages < 10)
    } catch (err) {
      errors++
      log.warn('metrics_batch_failed', { error: awsErrorName(err), kind: classifyAwsError(err) })
      if (classifyAwsError(err) === 'access_denied') throw err
    }
  }
  const rows = queries.map((q) => {
    const s = summarizePoints(series.get(q.q.Id!) ?? [])
    return { uid: q.uid, metric: q.key, stat: q.stat, summary: JSON.stringify({ ...s, periodSeconds: PERIOD, start: start.getTime(), end: end.getTime() }) }
  })
  const stmts = [db.prepare('DELETE FROM cloud_metrics WHERE connection_id = ? AND uid IN (SELECT value FROM json_each(?))').bind(connectionId, JSON.stringify([...new Set(rows.map((r) => r.uid))]))]
  for (let i = 0; i < rows.length; i += 400) {
    stmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO cloud_metrics (connection_id, uid, metric, stat, summary, collected_at)
           SELECT ?1, json_extract(j.value, '$.uid'), json_extract(j.value, '$.metric'), json_extract(j.value, '$.stat'), json_extract(j.value, '$.summary'), ?2 FROM json_each(?3) AS j`,
        )
        .bind(connectionId, now, JSON.stringify(rows.slice(i, i + 400))),
    )
  }
  await db.batch(stmts)
  return { stored: rows.length, errors }
}

export async function loadMetrics(db: D1Database, connectionId: string) {
  const rows = await db.prepare('SELECT uid, metric, stat, summary FROM cloud_metrics WHERE connection_id = ?').bind(connectionId).all<{ uid: string; metric: string; stat: string; summary: string }>()
  return rows.results.map((r) => ({ uid: r.uid, metric: r.metric, stat: r.stat, ...JSON.parse(r.summary) }))
}

/* ------------------------------------------------------------------ costs */

export const COST_DAYS = 60
export const MAX_CE_REQUESTS = 8
export const COST_REFRESH_MS = 20 * 3_600_000

const ymd = (d: Date) => d.toISOString().slice(0, 10)

export async function collectCosts(db: D1Database, connectionId: string, ctx: CollectorContext, now = Date.now()): Promise<{ status: 'collected' | 'cached' | 'failed'; requests: number; errorCode?: string }> {
  const meta = await db.prepare('SELECT last_collected_at, status FROM cloud_cost_meta WHERE connection_id = ?').bind(connectionId).first<{ last_collected_at: number; status: string }>()
  if (meta && meta.status === 'collected' && now - meta.last_collected_at < COST_REFRESH_MS) return { status: 'cached', requests: 0 }
  const ce = ctx.client(CostExplorerClient, 'us-east-1')
  const end = new Date(now)
  const start = new Date(now - COST_DAYS * 86_400_000)
  const rows: CostDay[] = []
  let requests = 0
  let token: string | undefined
  try {
    do {
      requests++
      const r = await ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: ymd(start), End: ymd(end) },
          Granularity: 'DAILY',
          Metrics: ['UnblendedCost', 'AmortizedCost'],
          GroupBy: [
            { Type: 'DIMENSION', Key: 'SERVICE' },
            { Type: 'DIMENSION', Key: 'REGION' },
          ],
          // Credits and refunds are not usage; including them would hide real spend and distort anomalies.
          Filter: { Not: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Credit', 'Refund'] } } },
          NextPageToken: token,
        }),
      )
      for (const day of r.ResultsByTime ?? []) {
        for (const g of day.Groups ?? []) {
          const u = g.Metrics?.UnblendedCost
          const a = g.Metrics?.AmortizedCost
          rows.push({
            day: day.TimePeriod!.Start!,
            service: (g.Keys?.[0] ?? 'Unknown').slice(0, 120),
            region: (g.Keys?.[1] || 'global').slice(0, 40),
            unblended: Number(u?.Amount ?? 0),
            amortized: Number(a?.Amount ?? 0),
            currency: u?.Unit ?? 'USD',
          })
        }
      }
      token = r.NextPageToken
    } while (token && requests < MAX_CE_REQUESTS - 1)

    let forecast: { amount: number; start: string; end: string } | null = null
    const nextMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 1))
    const tomorrow = new Date(now + 86_400_000)
    if (tomorrow < nextMonth) {
      try {
        requests++
        const f = await ce.send(new GetCostForecastCommand({ TimePeriod: { Start: ymd(tomorrow), End: ymd(nextMonth) }, Metric: 'UNBLENDED_COST', Granularity: 'MONTHLY' }))
        forecast = { amount: Number(f.Total?.Amount ?? 0), start: ymd(tomorrow), end: ymd(nextMonth) }
      } catch (err) {
        // Forecasts need enough history; a missing forecast is not a collection failure.
        log.info('cost_forecast_unavailable', { error: awsErrorName(err) })
      }
    }
    const stmts = [db.prepare('DELETE FROM cloud_cost_daily WHERE connection_id = ?').bind(connectionId)]
    for (let i = 0; i < rows.length; i += 500) {
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO cloud_cost_daily (connection_id, day, service, region, unblended, amortized, currency, retrieved_at)
             SELECT ?1, json_extract(j.value, '$.day'), json_extract(j.value, '$.service'), json_extract(j.value, '$.region'), json_extract(j.value, '$.unblended'), json_extract(j.value, '$.amortized'), json_extract(j.value, '$.currency'), ?2 FROM json_each(?3) AS j`,
          )
          .bind(connectionId, now, JSON.stringify(rows.slice(i, i + 500))),
      )
    }
    stmts.push(
      db
        .prepare('INSERT OR REPLACE INTO cloud_cost_meta (connection_id, forecast, last_collected_at, requests_used, status, error_code) VALUES (?, ?, ?, ?, ?, NULL)')
        .bind(connectionId, forecast ? JSON.stringify(forecast) : null, now, requests, 'collected'),
    )
    await db.batch(stmts)
    return { status: 'collected', requests }
  } catch (err) {
    const code = classifyAwsError(err) === 'access_denied' ? 'access_denied' : awsErrorName(err) === 'DataUnavailableException' ? 'data_unavailable' : classifyAwsError(err)
    log.warn('cost_collection_failed', { error: awsErrorName(err) })
    await db
      .prepare(
        'INSERT INTO cloud_cost_meta (connection_id, forecast, last_collected_at, requests_used, status, error_code) VALUES (?, NULL, ?, ?, ?, ?) ON CONFLICT (connection_id) DO UPDATE SET requests_used = excluded.requests_used, status = excluded.status, error_code = excluded.error_code',
      )
      .bind(connectionId, now, requests, 'failed', code)
      .run()
    return { status: 'failed', requests, errorCode: code }
  }
}

export async function loadCosts(db: D1Database, connectionId: string): Promise<CostDay[]> {
  const rows = await db.prepare('SELECT day, service, region, unblended, amortized, currency FROM cloud_cost_daily WHERE connection_id = ? ORDER BY day').bind(connectionId).all<CostDay>()
  return rows.results
}

export async function loadCostMeta(db: D1Database, connectionId: string) {
  const m = await db
    .prepare('SELECT forecast, last_collected_at, requests_used, status, error_code FROM cloud_cost_meta WHERE connection_id = ?')
    .bind(connectionId)
    .first<{ forecast: string | null; last_collected_at: number; requests_used: number; status: string; error_code: string | null }>()
  return m
    ? {
        forecast: m.forecast ? (JSON.parse(m.forecast) as { amount: number; start: string; end: string }) : null,
        lastCollectedAt: m.last_collected_at,
        requestsUsed: m.requests_used,
        status: m.status,
        errorCode: m.error_code,
      }
    : null
}
