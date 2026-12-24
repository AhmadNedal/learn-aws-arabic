/**
 * Memory-sensitive processing: chunked persistence, paged inventory reads, streaming analysis.
 * The streaming analysis is compared against a reference that materializes every result the way earlier versions did,
 * on a generated inventory, across several scans with fixes, regressions and removals.
 */
import { describe, expect, it } from 'vitest'
import { assessWellArchitected } from '../../src/cloud/assessment.ts'
import { aggregateSavings, buildContext, categoryScores, isFinding, runRules } from '../../src/cloud/engine.ts'
import type { CloudRelationship, CloudResource, JsonObject } from '../../src/cloud/model.ts'
import { runAnalysis } from '../../worker/cloud/analysis.ts'
import { countingDb, type DbCounters } from '../../worker/cloud/instrument.ts'
import { loadRelationships, loadResources, persistStage, reconcileRemovals } from '../../worker/cloud/inventory.ts'
import type { D1Database } from '../../worker/db.ts'
import { ACCOUNT, migratedDb, res } from '../helpers/fixtures.ts'

const PROFILES = ['basic', 'security', 'reliability'] as const

/** Deterministic generator, so a failure reproduces. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A mixed inventory whose configs drive rules into every status, with cross-resource references and edges. */
function inventory(n: number, seed: number, variant = 0) {
  const r = rng(seed)
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]
  const vpcs = ['vpc-1', 'vpc-2', 'vpc-3']
  const sgs: string[] = []
  const vols: string[] = []
  const out: CloudResource[] = []
  const rels: CloudRelationship[] = []
  for (const v of vpcs) out.push(res('ec2.vpc', v, { isDefault: v === 'vpc-1', cidr: '10.0.0.0/16', flowLogsEnabled: r() < 0.5 }))
  for (let i = 0; i < n; i++) {
    const kind = pick(['sg', 'vol', 'inst', 'bucket', 'queue', 'subnet', 'nat'] as const)
    const flip = r() < 0.3 ? variant : 0
    let cfg: JsonObject
    if (kind === 'sg') {
      const open = r() < 0.4 !== Boolean(flip % 2)
      cfg = { vpcId: pick(vpcs), isDefault: false, ingress: open ? [{ protocol: 'tcp', fromPort: 22, toPort: 22, cidrs: ['0.0.0.0/0'], ipv6Cidrs: [], groups: [], prefixLists: [] }] : [], egress: [] }
      sgs.push(`sg-${i}`)
      out.push(res('ec2.security_group', `sg-${i}`, cfg))
    } else if (kind === 'vol') {
      cfg = {
        volumeType: flip ? 'gp3' : pick(['gp2', 'gp3', 'io1']),
        sizeGiB: 1 + Math.floor(r() * 500),
        iops: null,
        throughput: null,
        encrypted: r() < 0.5,
        state: pick(['in-use', 'available']),
        attachedInstanceIds: [],
      }
      vols.push(`vol-${i}`)
      out.push(res('ec2.volume', `vol-${i}`, cfg))
    } else if (kind === 'inst') {
      const sg = sgs.length ? pick(sgs) : 'sg-none'
      cfg = {
        instanceType: pick(['t3.large', 'm5.xlarge', 't2.micro']),
        state: pick(['running', 'running', 'stopped']),
        hasPublicIp: r() < 0.5,
        securityGroupIds: [sg],
        volumeIds: vols.length ? [pick(vols)] : [],
        vpcId: pick(vpcs),
        imdsHttpTokens: flip ? 'required' : pick(['optional', 'required']),
        monitoring: pick(['enabled', 'disabled']),
        launchTime: '2025-01-01T00:00:00.000Z',
      }
      out.push(res('ec2.instance', `i-${i}`, cfg))
      rels.push({ from: res('ec2.instance', `i-${i}`, {}).uid, to: res('ec2.security_group', sg, {}).uid, kind: 'protected_by', confidence: 'confirmed', evidence: 'Instance.SecurityGroups' })
    } else if (kind === 'bucket') {
      cfg = {
        blockPublicAcls: r() < 0.5,
        ignorePublicAcls: r() < 0.5,
        blockPublicPolicy: true,
        restrictPublicBuckets: r() < 0.5,
        encryption: pick(['AES256', 'aws:kms', null]),
        versioning: pick(['Enabled', 'Suspended', null]),
      }
      out.push(res('s3.bucket', `b-${i}`, cfg, { region: 'global' }))
    } else if (kind === 'queue') {
      cfg = { deadLetterTargetArn: r() < 0.3 ? `arn:aws:sqs:us-east-1:${ACCOUNT}:q-${i - 1}` : null, encrypted: r() < 0.5 }
      out.push(res('sqs.queue', `q-${i}`, cfg, { arn: `arn:aws:sqs:us-east-1:${ACCOUNT}:q-${i}` }))
    } else if (kind === 'subnet') {
      out.push(res('ec2.subnet', `subnet-${i}`, { vpcId: pick(vpcs), availabilityZone: pick(['us-east-1a', 'us-east-1b']), isPublic: r() < 0.5, mapPublicIpOnLaunch: r() < 0.5 }))
    } else {
      out.push(res('ec2.nat_gateway', `nat-${i}`, { vpcId: pick(vpcs), subnetId: null, state: 'available' }))
    }
  }
  out.push(res('cloudtrail.trail', 'main', { isLogging: variant !== 1, multiRegion: true, managementEvents: true }))
  return { resources: out, relationships: rels }
}

async function connection(db: D1Database) {
  await db
    .prepare(
      "INSERT INTO cloud_connections (id, user_id, label, aws_account_id, role_arn, external_id, status, profiles, regions, template_version, created_at, updated_at) VALUES ('c1', 'user-a', 'x', ?, 'arn', 'e', 'active', '[]', '[\"us-east-1\"]', 1, 0, 0)",
    )
    .bind(ACCOUNT)
    .run()
}

async function store(db: D1Database, scanId: string, inv: ReturnType<typeof inventory>, recordChanges = false, chunkRows?: number) {
  await db.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, 'c1', 'succeeded', 'x', '[]', 'user-a', ?)").bind(scanId, Date.now()).run()
  await db.prepare('DELETE FROM cloud_resources').run()
  await persistStage(db, { connectionId: 'c1', scanId, collector: 'all', stageRegion: 'us-east-1', resources: inv.resources, relationships: inv.relationships, replaceRelationships: true, recordChanges, chunkRows })
}

type RefFinding = { id: string; state: 'open' | 'resolved'; result: string; evidence: string }

/** The pre-streaming algorithm: every result is materialized, every existing finding is loaded. */
function reference(prev: Map<string, RefFinding>, resources: CloudResource[], relationships: CloudRelationship[], now: number) {
  const types = [...new Set(resources.map((r) => r.type))]
  const { results } = runRules({
    accountId: ACCOUNT,
    profiles: [...PROFILES],
    regions: ['us-east-1'],
    resources,
    relationships,
    metrics: [],
    costs: [],
    metricsCollected: false,
    costsCollected: false,
    collectedTypes: types,
    now,
  })
  const byKey = new Map(results.map((r) => [`${r.ruleId}|${r.resourceUid}`, r]))
  const inventoryUids = new Set(resources.map((r) => r.uid))
  const next = new Map(prev)
  const events: string[] = []
  for (const r of results.filter(isFinding)) {
    const key = `${r.ruleId}|${r.resourceUid}`
    const p = prev.get(key)
    if (!p) events.push(`opened|${key}`)
    else if (p.state === 'resolved') events.push(`reopened|${key}`)
    next.set(key, { id: p?.id ?? key, state: 'open', result: r.status, evidence: JSON.stringify(r.evidence) })
  }
  for (const [key, f] of prev) {
    if (f.state !== 'open') continue
    const cur = byKey.get(key)
    const uid = key.slice(key.indexOf('|') + 1)
    const gone = !inventoryUids.has(uid) && !uid.includes(':account:')
    if ((cur && (cur.status === 'passed' || cur.status === 'not_applicable')) || (!cur && gone)) {
      next.set(key, { ...f, state: 'resolved' })
      events.push(`resolved|${key}`)
    }
  }
  const findings = results.filter(isFinding)
  return { next, events: events.sort(), scores: categoryScores(results), wa: assessWellArchitected(results), savings: aggregateSavings(findings), total: findings.length }
}

async function stored(db: D1Database) {
  const rows = await db.prepare('SELECT rule_id, resource_uid, state, result, evidence FROM cloud_findings').all<{ rule_id: string; resource_uid: string; state: string; result: string; evidence: string }>()
  return new Map(rows.results.map((f) => [`${f.rule_id}|${f.resource_uid}`, { state: f.state, result: f.result, evidence: f.evidence }]))
}

async function storedEvents(db: D1Database, scanId: string) {
  const rows = await db
    .prepare('SELECT e.event, f.rule_id, f.resource_uid FROM cloud_finding_events e JOIN cloud_findings f ON f.id = e.finding_id WHERE e.scan_id = ?')
    .bind(scanId)
    .all<{ event: string; rule_id: string; resource_uid: string }>()
  return rows.results.map((e) => `${e.event}|${e.rule_id}|${e.resource_uid}`).sort()
}

describe('streaming analysis', () => {
  it('matches the materializing reference across scans with fixes, regressions and removals, using bounded reads', async () => {
    const db = await migratedDb()
    await connection(db)
    let prev = new Map<string, RefFinding>()
    const variants = [0, 1, 0, 2]
    for (let scan = 0; scan < variants.length; scan++) {
      // Scan 2 drops a fifth of the inventory, so findings must resolve as resource_removed; scan 3 brings it back.
      const full = inventory(400, 7, variants[scan])
      const inv = scan === 2 ? { resources: full.resources.filter((_, i) => i % 5 !== 0), relationships: full.relationships } : full
      const scanId = `scan-${scan}`
      await store(db, scanId, inv)
      const now = Date.UTC(2026, 0, 1 + scan)
      const counters: DbCounters = { queries: 0, maxParamBytes: 0, rowsRead: null, rowsWritten: null, maxRowsReturned: 0 }
      const out = await runAnalysis(countingDb(db, counters), {
        connectionId: 'c1',
        accountId: ACCOUNT,
        scanId,
        profiles: [...PROFILES],
        regions: ['us-east-1'],
        collectedTypes: [...new Set(inv.resources.map((r) => r.type))],
        metricsCollected: false,
        costsCollected: false,
        now,
        chunk: 23,
        pageRows: 37,
      })
      const loaded = await loadResources(db, 'c1', ACCOUNT)
      const ref = reference(prev, loaded, await loadRelationships(db, 'c1'), now)
      const actual = await stored(db)
      expect(actual.size, `scan ${scan}`).toBe(ref.next.size)
      for (const [key, f] of ref.next) expect(actual.get(key), `${scan} ${key}`).toEqual({ state: f.state, result: f.result, evidence: f.evidence })
      expect(await storedEvents(db, scanId)).toEqual(ref.events)
      expect(out.findings).toBe(ref.total)
      expect(out.summary.scores).toEqual(ref.scores)
      expect(out.summary.savings).toEqual(ref.savings)
      const wa = await db.prepare("SELECT data FROM cloud_snapshots WHERE scan_id = ? AND kind = 'wa'").bind(scanId).first<{ data: string }>()
      expect(JSON.parse(wa!.data)).toEqual(ref.wa)
      // No single read returned more rows than one page or one chunk: the full finding table and result list never load.
      expect(counters.maxRowsReturned).toBeLessThanOrEqual(37)
      if (scan === 0) expect(ref.total).toBeGreaterThan(100)
      if (scan === 2) expect(ref.events.some((e) => e.startsWith('resolved|'))).toBe(true)
      if (scan === 3) expect(ref.events.some((e) => e.startsWith('reopened|'))).toBe(true)
      prev = new Map([...ref.next].map(([k, f]) => [k, f]))
    }
  })

  it('is idempotent when the analysis step runs again', async () => {
    const db = await migratedDb()
    await connection(db)
    const inv = inventory(150, 3)
    await store(db, 's1', inv)
    const p = {
      connectionId: 'c1',
      accountId: ACCOUNT,
      scanId: 's1',
      profiles: [...PROFILES],
      regions: ['us-east-1'],
      collectedTypes: [...new Set(inv.resources.map((r) => r.type))],
      metricsCollected: false,
      costsCollected: false,
      chunk: 11,
    }
    const a = await runAnalysis(db, p)
    const before = await stored(db)
    const b = await runAnalysis(db, { ...p, now: Date.now() + 1000 })
    expect(await stored(db)).toEqual(before)
    expect(b.opened).toBe(a.opened)
    const dup = await db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM cloud_finding_events GROUP BY finding_id, scan_id, event HAVING COUNT(*) > 1)').first<{ n: number }>()
    expect(dup!.n).toBe(0)
  })

  it('resolves the same lifecycle as indexed and linear cross-resource lookups', () => {
    const inv = inventory(300, 11)
    const ctx = buildContext({
      accountId: ACCOUNT,
      profiles: [...PROFILES],
      regions: ['us-east-1'],
      resources: inv.resources,
      relationships: inv.relationships,
      metrics: [],
      costs: [],
      metricsCollected: false,
      costsCollected: false,
      collectedTypes: [],
    })
    for (const t of ['ec2.volume', 'ec2.security_group']) for (const r of ctx.byType(t)) expect(ctx.byNativeId(t, r.nativeId)).toBe(ctx.byType(t).find((x) => x.nativeId === r.nativeId))
    for (const v of ['vpc-1', 'vpc-2', 'vpc-x']) expect(ctx.where('ec2.subnet', 'vpcId', v)).toEqual(ctx.byType('ec2.subnet').filter((s) => s.config.vpcId === v))
    expect(ctx.where('sqs.queue', 'deadLetterTargetArn', null)).toEqual(ctx.byType('sqs.queue').filter((q) => q.config.deadLetterTargetArn === null))
  })
})

describe('chunked persistence', () => {
  it('reads inventory in uid order, page by page', async () => {
    const db = await migratedDb()
    await connection(db)
    const inv = inventory(120, 5)
    await store(db, 's1', { resources: [...inv.resources].reverse(), relationships: inv.relationships })
    const counters: DbCounters = { queries: 0, maxParamBytes: 0, rowsRead: null, rowsWritten: null, maxRowsReturned: 0 }
    const paged = await loadResources(countingDb(db, counters), 'c1', ACCOUNT, { pageSize: 10 })
    expect(paged.map((r) => r.uid)).toEqual([...inv.resources.map((r) => r.uid)].sort())
    expect(counters.queries).toBe(Math.floor(paged.length / 10) + 1)
    expect(counters.maxRowsReturned).toBe(10)
    const sub = await loadResources(db, 'c1', ACCOUNT, { types: ['ec2.volume'], region: 'us-east-1', pageSize: 7 })
    expect(sub.every((r) => r.type === 'ec2.volume')).toBe(true)
    expect(sub.length).toBe(inv.resources.filter((r) => r.type === 'ec2.volume').length)
    const rels = await loadRelationships(db, 'c1', { pageSize: 9 })
    expect(rels.length).toBe(new Set(inv.relationships.map((e) => `${e.from}|${e.to}|${e.kind}`)).size)
  })

  it('writes bounded batches and resumes after an interrupted step without losing or duplicating change events', async () => {
    const db = await migratedDb()
    await connection(db)
    const first = inventory(260, 9)
    await store(db, 's1', first)
    // Second scan: every config changes. The step fails at its third batch, then the Workflow retries it.
    const second = { resources: first.resources.map((r) => ({ ...r, config: { ...r.config, rev: 2 } })), relationships: first.relationships }
    await db.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('s2', 'c1', 'succeeded', 'x', '[]', 'user-a', 0)").run()
    let batches = 0
    let maxStatements = 0
    const flaky: D1Database = {
      prepare: (q) => db.prepare(q),
      async batch(stmts) {
        maxStatements = Math.max(maxStatements, stmts.length)
        if (++batches === 3) throw new Error('D1_ERROR: simulated network failure')
        return db.batch(stmts)
      },
    }
    const args = {
      connectionId: 'c1',
      scanId: 's2',
      collector: 'all',
      stageRegion: 'us-east-1',
      resources: second.resources,
      relationships: second.relationships,
      replaceRelationships: true,
      recordChanges: true,
      chunkRows: 40,
    }
    await expect(persistStage(flaky, args)).rejects.toThrow('simulated')
    // Interrupted between chunks: nothing is half written, and no edge was removed.
    const mid = await db.prepare("SELECT COUNT(*) AS n FROM cloud_changes WHERE scan_id = 's2'").first<{ n: number }>()
    const updated = await db.prepare("SELECT COUNT(*) AS n FROM cloud_resources WHERE last_scan_id = 's2'").first<{ n: number }>()
    expect(mid!.n).toBe(updated!.n)
    expect(mid!.n % 40).toBe(0)
    const edges = (await loadRelationships(db, 'c1')).length
    await persistStage(flaky, args)
    const changes = await db.prepare("SELECT change_kind, COUNT(*) AS n FROM cloud_changes WHERE scan_id = 's2' GROUP BY change_kind").all<{ change_kind: string; n: number }>()
    expect(changes.results).toEqual([{ change_kind: 'modified', n: second.resources.length }])
    expect((await loadRelationships(db, 'c1')).length).toBe(edges)
    // One chunk's change events and upserts per batch: at most two statements per 40 rows here.
    expect(maxStatements).toBeLessThanOrEqual(2)
  })

  it('reconciles a mass removal in bounded chunks and resumes after an interruption', async () => {
    const db = await migratedDb()
    await connection(db)
    const vols = Array.from({ length: 120 }, (_, i) => res('ec2.volume', `vol-${String(i).padStart(3, '0')}`, { volumeType: 'gp3', sizeGiB: 1 }))
    await store(db, 's1', { resources: vols, relationships: [] })
    await db.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('s2', 'c1', 'succeeded', 'x', '[]', 'user-a', 0)").run()
    await persistStage(db, { connectionId: 'c1', scanId: 's2', collector: 'all', stageRegion: 'us-east-1', resources: vols.slice(0, 20), relationships: [], replaceRelationships: true, recordChanges: true })
    let batches = 0
    const counters: DbCounters = { queries: 0, maxParamBytes: 0, rowsRead: null, rowsWritten: null, maxRowsReturned: 0 }
    const counted = countingDb(db, counters)
    const flaky: D1Database = {
      prepare: (q) => counted.prepare(q),
      async batch(stmts) {
        if (++batches === 2) throw new Error('D1_ERROR: simulated')
        return counted.batch(stmts)
      },
    }
    const args = { connectionId: 'c1', scanId: 's2', stages: [{ region: 'us-east-1', types: ['ec2.volume'] }], scannedRegions: ['us-east-1'], recordChanges: true, chunkRows: 25 }
    await expect(reconcileRemovals(flaky, args)).rejects.toThrow('simulated')
    await reconcileRemovals(flaky, args)
    const left = await db.prepare("SELECT COUNT(*) AS n FROM cloud_resources WHERE type = 'ec2.volume'").first<{ n: number }>()
    expect(left!.n).toBe(20)
    const events = await db.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT uid) AS u FROM cloud_changes WHERE scan_id = 's2' AND change_kind = 'removed'").first<{ n: number; u: number }>()
    expect(events).toEqual({ n: 100, u: 100 })
    expect(counters.maxRowsReturned).toBeLessThanOrEqual(25)
  })

  it('sweeps stale edges only after a complete stage', async () => {
    const db = await migratedDb()
    await connection(db)
    const inv = inventory(80, 2)
    await store(db, 's1', inv)
    const before = (await loadRelationships(db, 'c1')).length
    expect(before).toBeGreaterThan(2)
    const fewer = inv.relationships.slice(0, 2)
    const base = { connectionId: 'c1', collector: 'all', stageRegion: 'us-east-1', resources: inv.resources, relationships: fewer, recordChanges: false }
    await db
      .prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('s2', 'c1', 'succeeded', 'x', '[]', 'user-a', 0), ('s3', 'c1', 'succeeded', 'x', '[]', 'user-a', 0)")
      .run()
    await persistStage(db, { ...base, scanId: 's2', replaceRelationships: false })
    expect((await loadRelationships(db, 'c1')).length).toBe(before)
    await persistStage(db, { ...base, scanId: 's3', replaceRelationships: true })
    expect((await loadRelationships(db, 'c1')).length).toBe(new Set(fewer.map((e) => `${e.from}|${e.to}|${e.kind}`)).size)
  })
})
