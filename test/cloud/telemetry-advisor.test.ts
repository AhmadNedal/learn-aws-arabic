import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch'
import { CostExplorerClient, GetCostAndUsageCommand, GetCostForecastCommand } from '@aws-sdk/client-cost-explorer'
import { mockClient } from 'aws-sdk-client-mock'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { askAdvisor, validateReferences, type AdvisorContext } from '../../worker/cloud/advisor.ts'
import { collectorContext } from '../../worker/cloud/aws.ts'
import { redact } from '../../worker/cloud/core.ts'
import { collectCosts, collectMetrics, loadCostMeta, loadCosts, loadMetrics } from '../../worker/cloud/telemetry.ts'
import { ACCOUNT, migratedDb, res } from '../helpers/fixtures.ts'

const session = { accountId: ACCOUNT, credentials: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' } }

async function dbWithConnection() {
  const db = await migratedDb()
  await db.prepare("INSERT INTO cloud_connections (id, user_id, label, external_id, status, profiles, template_version, created_at, updated_at) VALUES ('c1', 'user-a', 'x', 'e', 'active', '[]', 1, 0, 0)").run()
  return db
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('log redaction', () => {
  it('replaces secret-looking keys at any depth', () => {
    const out = redact({ a: 1, SecretAccessKey: 'x', nested: { sessionToken: 'y', list: [{ password: 'z', ok: true }] }, ExternalId: 'e' }) as Record<string, any>
    expect(out).toEqual({ a: 1, SecretAccessKey: '[redacted]', nested: { sessionToken: '[redacted]', list: [{ password: '[redacted]', ok: true }] }, ExternalId: '[redacted]' })
  })
})

describe('metrics collection', () => {
  it('builds queries for supported resources and stores summaries', async () => {
    const db = await dbWithConnection()
    const cw = mockClient(CloudWatchClient)
    const now = Date.UTC(2026, 11, 1)
    cw.on(GetMetricDataCommand).callsFake((input: { MetricDataQueries: { Id: string }[] }) => ({
      MetricDataResults: input.MetricDataQueries.map((q) => ({ Id: q.Id, Timestamps: [new Date(now - 7200_000), new Date(now - 3600_000)], Values: [2, 4] })),
    }))
    const resources = [
      { ...res('ec2.instance', 'i-1', { state: 'running' }), firstSeenAt: 0, lastSeenAt: 0 },
      { ...res('ec2.instance', 'i-2', { state: 'stopped' }), firstSeenAt: 0, lastSeenAt: 0 },
      { ...res('lambda.function', 'fn', {}), firstSeenAt: 0, lastSeenAt: 0 },
    ]
    const r = await collectMetrics(db, 'c1', collectorContext({ DB: db }, session, 'us-east-1'), resources, now)
    expect(r.stored).toBe(6)
    const sent = cw.commandCalls(GetMetricDataCommand)[0].args[0].input
    expect(sent.MetricDataQueries!.every((q) => q.MetricStat!.Period === 3600)).toBe(true)
    const m = await loadMetrics(db, 'c1')
    const cpu = m.find((x) => x.metric === 'CPUUtilization')
    expect(cpu).toMatchObject({ average: 3, maximum: 4, points: 2 })
    expect(m.some((x) => x.metric === 'DurationMax' && x.stat === 'Maximum')).toBe(true)
  })
})

describe('cost collection', () => {
  it('collects daily costs with a forecast, caches for 20 hours, and records failures', async () => {
    const db = await dbWithConnection()
    const ce = mockClient(CostExplorerClient)
    ce.on(GetCostAndUsageCommand).resolves({
      ResultsByTime: [
        {
          TimePeriod: { Start: '2026-11-30', End: '2026-12-01' },
          Groups: [{ Keys: ['Amazon Elastic Compute Cloud - Compute', 'us-east-1'], Metrics: { UnblendedCost: { Amount: '12.5', Unit: 'USD' }, AmortizedCost: { Amount: '12', Unit: 'USD' } } }],
        },
      ],
    })
    ce.on(GetCostForecastCommand).resolves({ Total: { Amount: '300', Unit: 'USD' } })
    const ctx = collectorContext({ DB: db }, session, 'us-east-1')
    const now = Date.UTC(2026, 11, 10)
    expect(await collectCosts(db, 'c1', ctx, now)).toEqual({ status: 'collected', requests: 2 })
    expect(await loadCosts(db, 'c1')).toEqual([{ day: '2026-11-30', service: 'Amazon Elastic Compute Cloud - Compute', region: 'us-east-1', unblended: 12.5, amortized: 12, currency: 'USD' }])
    expect((await loadCostMeta(db, 'c1'))?.forecast?.amount).toBe(300)
    expect(await collectCosts(db, 'c1', ctx, now + 3_600_000)).toEqual({ status: 'cached', requests: 0 })
    ce.on(GetCostAndUsageCommand).rejects(Object.assign(new Error('no'), { name: 'AccessDeniedException' }))
    const failed = await collectCosts(db, 'c1', ctx, now + 25 * 3_600_000)
    expect(failed.status).toBe('failed')
    expect(failed.errorCode).toBe('access_denied')
    expect(ce.commandCalls(GetCostAndUsageCommand).length).toBe(2)
  })
})

describe('advisor', () => {
  const ctx: AdvisorContext = {
    account: { resources: 3, regions: ['us-east-1'], byType: {} },
    scores: { security: 50 },
    savings: null,
    costs: null,
    findings: [{ id: 'f-1', ruleId: 'sec.sg.ssh_open', severity: 'high', category: 'security', resource: 'web', resourceType: 'ec2.security_group', region: 'us-east-1', evidence: [], monthlySavingsUsd: null }],
  }

  it('drops references that are not in the context', () => {
    const out = validateReferences(
      { answer: 'x', references: [{ findingId: 'f-1' }, { findingId: 'invented' }], actions: [{ title: 't', findingId: 'invented', priority: 'now' }], confidence: 'high', outOfScope: false },
      ctx,
    )
    expect(out.references).toEqual([{ findingId: 'f-1' }])
    expect(out.actions[0].findingId).toBeUndefined()
    expect(out.droppedReferences).toBe(1)
  })

  it('sends only the summarized context and validates the model output', async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body))
      expect(body.messages[0].content).toContain('sec.sg.ssh_open')
      expect(body.messages[0].content).not.toMatch(/SecretAccessKey|sessionToken/i)
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '```json\n{"answer":"أغلق المنفذ 22","references":[{"findingId":"f-1"}],"actions":[],"confidence":"high","outOfScope":false}\n```' }] }))
    })
    const a = await askAdvisor({ DB: null as never, ANTHROPIC_API_KEY: 'test-key' }, 'ماذا أصلح؟', ctx, fetcher as typeof fetch)
    expect(a.answer).toBe('أغلق المنفذ 22')
    expect(a.references).toEqual([{ findingId: 'f-1' }])
  })

  it('rejects malformed model output and missing configuration', async () => {
    const bad = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'no json here' }] })))
    await expect(askAdvisor({ DB: null as never, ANTHROPIC_API_KEY: 'k' }, 'q?', ctx, bad as typeof fetch)).rejects.toMatchObject({ code: 'ai_failed' })
    await expect(askAdvisor({ DB: null as never }, 'q?', ctx)).rejects.toMatchObject({ code: 'ai_not_configured' })
  })
})
