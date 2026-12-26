/**
 * HTTP API for Cloud Intelligence, mounted at /api/cloud/*.
 * Every route requires a signed-in user and resolves connections through user_id, so one user can never read another user's data.
 * Errors are returned as stable codes; AWS error messages and stack traces never reach the browser.
 */
import { z } from 'zod'
import { buildCloudGraph, compareGraphs, type CloudGraph } from '../../src/cloud/architecture.ts'
import { dailyTotals, detectAnomalies, naiveForecast, summarizeCosts } from '../../src/cloud/analytics.ts'
import { CreateConnectionInput, FeedbackInput, type PermissionProfile, UpdateConnectionInput, ValidateConnectionInput } from '../../src/cloud/model.ts'
import type { User } from '../auth.ts'
import { rateLimit } from '../db.ts'
import { json } from '../http.ts'
import { AdvisorQuestion, askAdvisor, type AdvisorContext } from './advisor.ts'
import { SUPPORTED_REGIONS } from './collectors/registry.ts'
import { listFeedback, submitFeedback } from './feedback.ts'
import { createConnection, disconnectConnection, getConnection, listConnections, publicConnection, templateFor, updateConnection, validateConnection } from './connections.ts'
import { audit, CloudError, type CloudEnv, log } from './core.ts'
import { loadRelationships, loadResources, toStoredResource } from './inventory.ts'
import { actionsFor, DATA_DENY_ACTIONS, PROFILE_DESCRIPTIONS, ROLE_NAME, SENSITIVE_METADATA_ACTIONS, TEMPLATE_VERSION } from './permissions.ts'
import { cancelScan, getScanForUser, listScans, publicScan, scanAccounting, scanStages, scanSteps, startScan, type ExecutionContextLike } from './scan.ts'
import { isOperator, platformMetrics, verifyScan } from './monitoring.ts'
import { loadCostMeta, loadCosts } from './telemetry.ts'
import { sandboxAction, sandboxView } from './sandbox.ts'
import { SandboxAction } from '../../src/cloud/sandbox.ts'

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    throw new CloudError('invalid_input')
  }
  const r = schema.safeParse(raw)
  if (!r.success) throw new CloudError('invalid_input')
  return r.data
}

async function limit(env: CloudEnv, key: string, max: number, windowSec: number) {
  if (!(await rateLimit(env.DB, key, max, windowSec))) throw new CloudError('rate_limited', 429)
}

const intParam = (url: URL, name: string, def: number, max: number) => {
  const v = Number(url.searchParams.get(name))
  return Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), max) : def
}

async function latestSnapshot<T>(env: CloudEnv, connectionId: string, kind: string): Promise<{ data: T; scanId: string; createdAt: number } | null> {
  const r = await env.DB.prepare('SELECT data, scan_id, created_at FROM cloud_snapshots WHERE connection_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1')
    .bind(connectionId, kind)
    .first<{ data: string; scan_id: string; created_at: number }>()
  return r ? { data: JSON.parse(r.data) as T, scanId: r.scan_id, createdAt: r.created_at } : null
}

const ID = /^[0-9a-f-]{36}$/

/** Malformed percent-encoding is a bad request, not a server error. */
function decodePart(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    throw new CloudError('invalid_input')
  }
}

const MAX_OFFSET = 1_000_000
const offsetParam = (url: URL) => {
  const v = Number(url.searchParams.get('offset'))
  return Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), MAX_OFFSET) : 0
}

export async function handleCloud(path: string, request: Request, env: CloudEnv, user: User, exec: ExecutionContextLike | null): Promise<Response> {
  try {
    return await route(path, request, env, user, exec)
  } catch (err) {
    if (err instanceof CloudError) return json({ error: err.code }, err.status)
    log.error('cloud_api_error', { path: path.replace(/[0-9a-f-]{36}/g, ':id'), error: (err as Error)?.name ?? 'Error' })
    return json({ error: 'server_error' }, 500)
  }
}

async function route(path: string, request: Request, env: CloudEnv, user: User, exec: ExecutionContextLike | null): Promise<Response> {
  const url = new URL(request.url)
  const m = request.method
  const parts = path
    .replace(/^\/api\/cloud\/?/, '')
    .split('/')
    .filter(Boolean)
  const db = env.DB

  if (parts[0] === 'status' && m === 'GET') {
    return json({
      platformConfigured: Boolean(env.SAHABA_BROKER_ROLE_ARN && env.SAHABA_AWS_ACCESS_KEY_ID && env.SAHABA_AWS_SECRET_ACCESS_KEY),
      scansAvailable: Boolean(env.SCAN_WORKFLOW) || env.CLOUD_INLINE_SCANS === 'true',
      aiConfigured: Boolean(env.ANTHROPIC_API_KEY),
      roleName: ROLE_NAME,
      templateVersion: TEMPLATE_VERSION,
      profiles: Object.keys(PROFILE_DESCRIPTIONS),
      supportedRegions: SUPPORTED_REGIONS,
      operator: isOperator(env, user),
    })
  }

  // Aggregate platform health for the operator only; anyone else gets the same 404 as an unknown route.
  if (parts[0] === 'admin' && parts.length === 2 && m === 'GET') {
    if (!isOperator(env, user)) throw new CloudError('not_found', 404)
    if (parts[1] === 'metrics') return json({ metrics: await platformMetrics(db, intParam(url, 'days', 7, 90)) })
    if (parts[1] === 'feedback') return json(await listFeedback(db))
    throw new CloudError('not_found', 404)
  }

  if (parts[0] === 'feedback' && parts.length === 1 && m === 'POST') {
    await limit(env, `cloud-feedback:${user.id}`, 10, 3600)
    const input = await body(request, FeedbackInput)
    return json({ id: await submitFeedback(db, user.id, input) }, 201)
  }

  // What each permission profile lets Sahaba call, straight from the collectors that generate the role template.
  // The lab: a simulated account per user. Actions change only that user's JSON state; nothing reaches AWS.
  if (parts[0] === 'sandbox') {
    if (parts.length === 1 && m === 'GET') return json(await sandboxView(db, user.id))
    if (parts.length === 2 && parts[1] === 'actions' && m === 'POST') {
      await limit(env, `cloud-sandbox:${user.id}`, 300, 3600)
      const input = await body(request, SandboxAction)
      return json(await sandboxAction(db, user.id, input))
    }
    throw new CloudError('not_found', 404)
  }

  if (parts[0] === 'permissions' && parts.length === 1 && m === 'GET') {
    const profiles = (Object.keys(PROFILE_DESCRIPTIONS) as PermissionProfile[]).map((profile) => {
      const services = new Map<string, string[]>()
      for (const a of actionsFor([profile])) {
        const service = a.split(':')[0]
        services.set(service, [...(services.get(service) ?? []), a])
      }
      return { profile, services: [...services].map(([service, actions]) => ({ service, actions })).sort((a, b) => a.service.localeCompare(b.service)) }
    })
    return json({ profiles, denied: [...DATA_DENY_ACTIONS].sort(), deniedUnlessWorkload: [...SENSITIVE_METADATA_ACTIONS].sort(), roleName: ROLE_NAME })
  }

  if (parts[0] === 'scans' && parts[1]) {
    if (!ID.test(parts[1])) throw new CloudError('not_found', 404)
    if (parts.length === 2 && m === 'GET') {
      const row = await getScanForUser(db, user.id, parts[1])
      return json({ scan: publicScan(row), stages: await scanStages(db, row.id), requests: await scanAccounting(db, row.id), steps: await scanSteps(db, row.id), verification: await verifyScan(db, row) })
    }
    if (parts[2] === 'cancel' && m === 'POST') {
      await cancelScan(env, user.id, parts[1])
      return json({ ok: true })
    }
    throw new CloudError('not_found', 404)
  }

  if (parts[0] !== 'connections') throw new CloudError('not_found', 404)

  if (parts.length === 1) {
    if (m === 'GET') return json({ connections: (await listConnections(db, user.id)).map((c) => publicConnection(c)) })
    if (m === 'POST') {
      await limit(env, `cloud-create:${user.id}`, 10, 3600)
      const input = await body(request, CreateConnectionInput)
      const c = await createConnection(db, user.id, input.label, input.profiles)
      return json({ connection: publicConnection(c, true) }, 201)
    }
    throw new CloudError('not_found', 404)
  }

  const id = parts[1]
  if (!ID.test(id)) throw new CloudError('not_found', 404)
  const sub = parts[2]

  if (!sub) {
    if (m === 'GET') return json({ connection: publicConnection(await getConnection(db, user.id, id), true) })
    if (m === 'PATCH') {
      const patch = await body(request, UpdateConnectionInput)
      return json({ connection: publicConnection(await updateConnection(db, user.id, id, patch), true) })
    }
    if (m === 'DELETE') {
      await disconnectConnection(db, user.id, id)
      return json({ ok: true })
    }
    throw new CloudError('not_found', 404)
  }

  if (sub === 'template' && m === 'GET') {
    const c = await getConnection(db, user.id, id)
    if (c.kind === 'sandbox') throw new CloudError('sandbox_not_supported', 400)
    const tpl = templateFor(env, c)
    return new Response(JSON.stringify(tpl, null, 2), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="sahaba-readonly-role-v${TEMPLATE_VERSION}.json"` },
    })
  }

  if (sub === 'validate' && m === 'POST') {
    await limit(env, `cloud-validate:${user.id}`, 20, 3600)
    const input = await body(request, ValidateConnectionInput)
    const c = await validateConnection(env, user.id, id, input.roleArn)
    return json({ connection: publicConnection(c, true) })
  }

  if (sub === 'scans') {
    if (m === 'POST') {
      await limit(env, `cloud-scan:${user.id}`, 20, 3600)
      // Ownership first, so nobody can spend another user's per-connection allowance.
      const owned = await getConnection(db, user.id, id)
      await limit(env, `cloud-scan-conn:${id}`, 6, 3600)
      // One AWS account may back several connections; its scans share one allowance.
      if (owned.awsAccountId && owned.kind !== 'sandbox') await limit(env, `cloud-scan-acct:${owned.awsAccountId}`, 10, 3600)
      const scanId = await startScan(env, exec, user.id, id)
      return json({ scanId }, 202)
    }
    if (m === 'GET') return json({ scans: await listScans(db, user.id, id, intParam(url, 'limit', 20, 100)) })
    throw new CloudError('not_found', 404)
  }

  // Everything below is read-only and scoped to a connection owned by the user.
  const c = await getConnection(db, user.id, id)
  if (m !== 'GET' && !(sub === 'advisor' && m === 'POST')) throw new CloudError('not_found', 404)

  switch (sub) {
    case 'overview': {
      const [scans, score, prevScores, counts, costMeta] = await Promise.all([
        listScans(db, user.id, id, 1),
        latestSnapshot<Record<string, unknown>>(env, id, 'security_score'),
        db.prepare("SELECT data, created_at FROM cloud_snapshots WHERE connection_id = ? AND kind = 'security_score' ORDER BY created_at DESC LIMIT 10").bind(id).all<{ data: string; created_at: number }>(),
        db.prepare('SELECT type, COUNT(*) AS n FROM cloud_resources WHERE connection_id = ? GROUP BY type').bind(id).all<{ type: string; n: number }>(),
        loadCostMeta(db, id),
      ])
      const history = prevScores.results.map((r) => {
        const d = JSON.parse(r.data) as { securityScore: number | null; savings?: { monthlyUsd: number }; findings?: { total: number } }
        return { at: r.created_at, securityScore: d.securityScore, savings: d.savings?.monthlyUsd ?? 0, findings: d.findings?.total ?? 0 }
      })
      return json({
        connection: publicConnection(c),
        lastScan: scans[0] ?? null,
        summary: score?.data ?? null,
        history: history.reverse(),
        resourceCounts: Object.fromEntries(counts.results.map((r) => [r.type, r.n])),
        costMeta,
      })
    }
    case 'resources': {
      if (parts[3]) {
        const uid = decodePart(parts[3])
        const row = await db
          .prepare('SELECT uid, type, service, region, native_id, arn, name, tags, config, source_api, first_seen_at, last_seen_at FROM cloud_resources WHERE connection_id = ? AND uid = ?')
          .bind(id, uid)
          .first()
        if (!row) throw new CloudError('not_found', 404)
        const [rels, findings, changes, metrics] = await Promise.all([
          db.prepare('SELECT from_uid, to_uid, kind, confidence, evidence FROM cloud_relationships WHERE connection_id = ? AND (from_uid = ? OR to_uid = ?) LIMIT 200').bind(id, uid, uid).all(),
          db
            .prepare("SELECT id, rule_id, severity, category, result, confidence, evidence, impact, first_detected_at FROM cloud_findings WHERE connection_id = ? AND resource_uid = ? AND state = 'open'")
            .bind(id, uid)
            .all(),
          db.prepare('SELECT scan_id, change_kind, categories, paths, at FROM cloud_changes WHERE connection_id = ? AND uid = ? ORDER BY at DESC LIMIT 20').bind(id, uid).all(),
          db.prepare('SELECT metric, stat, summary FROM cloud_metrics WHERE connection_id = ? AND uid = ?').bind(id, uid).all<{ metric: string; stat: string; summary: string }>(),
        ])
        return json({
          resource: toStoredResource(c.awsAccountId ?? '', row as never),
          relationships: rels.results,
          findings: findings.results.map((f) => ({
            ...f,
            evidence: JSON.parse(String((f as { evidence: string }).evidence)),
            impact: (f as { impact: string | null }).impact ? JSON.parse(String((f as { impact: string }).impact)) : null,
          })),
          changes: changes.results.map((x) => ({ ...x, categories: JSON.parse(String((x as { categories: string }).categories)), paths: JSON.parse(String((x as { paths: string }).paths)) })),
          metrics: metrics.results.map((x) => ({ metric: x.metric, stat: x.stat, ...JSON.parse(x.summary) })),
        })
      }
      const where = ['r.connection_id = ?']
      const args: unknown[] = [id]
      const type = url.searchParams.get('type')
      const region = url.searchParams.get('region')
      const service = url.searchParams.get('service')
      const q = url.searchParams.get('q')?.trim().slice(0, 100)
      if (type) {
        where.push('r.type = ?')
        args.push(type)
      }
      if (region) {
        where.push('r.region = ?')
        args.push(region)
      }
      if (service) {
        where.push('r.service = ?')
        args.push(service)
      }
      if (q) {
        where.push("(r.name LIKE ? ESCAPE '\\' OR r.native_id LIKE ? ESCAPE '\\')")
        args.push(`%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`, `%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`)
      }
      const lim = intParam(url, 'limit', 100, 500)
      const off = offsetParam(url)
      const [rows, total, facets] = await Promise.all([
        db
          .prepare(
            `SELECT r.uid, r.type, r.service, r.region, r.native_id, r.name, r.last_seen_at, (SELECT COUNT(*) FROM cloud_findings f WHERE f.connection_id = r.connection_id AND f.resource_uid = r.uid AND f.state = 'open') AS open_findings
             FROM cloud_resources r WHERE ${where.join(' AND ')} ORDER BY r.type, r.name LIMIT ? OFFSET ?`,
          )
          .bind(...args, lim, off)
          .all(),
        db
          .prepare(`SELECT COUNT(*) AS n FROM cloud_resources r WHERE ${where.join(' AND ')}`)
          .bind(...args)
          .first<{ n: number }>(),
        db.prepare('SELECT type, region, COUNT(*) AS n FROM cloud_resources WHERE connection_id = ? GROUP BY type, region').bind(id).all<{ type: string; region: string; n: number }>(),
      ])
      return json({ resources: rows.results, total: total?.n ?? 0, facets: facets.results })
    }
    case 'findings': {
      const where = ['f.connection_id = ?']
      const args: unknown[] = [id]
      const state = url.searchParams.get('state') ?? 'open'
      if (state === 'open' || state === 'resolved') {
        where.push('f.state = ?')
        args.push(state)
      }
      for (const key of ['category', 'severity', 'rule_id'] as const) {
        const v = url.searchParams.get(key === 'rule_id' ? 'rule' : key)
        if (v) {
          where.push(`f.${key} = ?`)
          args.push(v)
        }
      }
      const rows = await db
        .prepare(
          `SELECT f.id, f.rule_id, f.rule_version, f.resource_uid, f.category, f.severity, f.confidence, f.result, f.state, f.evidence, f.impact, f.first_detected_at, f.last_detected_at, f.resolved_at,
             r.name AS resource_name, r.type AS resource_type, r.region AS resource_region, r.native_id AS resource_native_id
           FROM cloud_findings f LEFT JOIN cloud_resources r ON r.connection_id = f.connection_id AND r.uid = f.resource_uid
           WHERE ${where.join(' AND ')}
           ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, f.first_detected_at LIMIT ?`,
        )
        .bind(...args, intParam(url, 'limit', 2000, 5000))
        .all<Record<string, unknown>>()
      return json({ findings: rows.results.map((f) => ({ ...f, evidence: JSON.parse(String(f.evidence)), impact: f.impact ? JSON.parse(String(f.impact)) : null })) })
    }
    case 'rules': {
      const scan = await db.prepare("SELECT id FROM cloud_scans WHERE connection_id = ? AND status IN ('succeeded', 'partial') ORDER BY created_at DESC LIMIT 1").bind(id).first<{ id: string }>()
      if (!scan) return json({ stats: [] })
      const rows = await db.prepare('SELECT * FROM cloud_rule_stats WHERE scan_id = ?').bind(scan.id).all()
      return json({ scanId: scan.id, stats: rows.results })
    }
    case 'costs': {
      const costs = await loadCosts(db, id)
      const meta = await loadCostMeta(db, id)
      const today = new Date().toISOString().slice(0, 10)
      const summary = costs.length ? summarizeCosts(costs, today) : null
      return json({
        enabled: c.costEnabled,
        meta,
        summary,
        daily: dailyTotals(costs),
        anomalies: detectAnomalies(costs),
        forecast: meta?.forecast ? { monthEnd: Math.round(((summary?.monthToDate ?? 0) + meta.forecast.amount) * 100) / 100, method: 'cost_explorer' } : costs.length ? naiveForecast(costs, today) : null,
      })
    }
    case 'architecture': {
      if (parts[3] === 'snapshots') {
        const rows = await db.prepare("SELECT id, scan_id, created_at FROM cloud_snapshots WHERE connection_id = ? AND kind = 'architecture' ORDER BY created_at DESC LIMIT 30").bind(id).all()
        return json({ snapshots: rows.results })
      }
      if (parts[3] === 'compare') {
        const base = url.searchParams.get('base') ?? ''
        const target = url.searchParams.get('target') ?? ''
        const load = async (sid: string) => {
          const r = await db.prepare("SELECT data FROM cloud_snapshots WHERE connection_id = ? AND kind = 'architecture' AND id = ?").bind(id, sid).first<{ data: string }>()
          if (!r) throw new CloudError('not_found', 404)
          return JSON.parse(r.data) as CloudGraph
        }
        return json({ diff: compareGraphs(await load(base), await load(target)) })
      }
      const resources = await loadResources(db, id, c.awsAccountId ?? '')
      const relationships = await loadRelationships(db, id)
      const regions = url.searchParams.getAll('region').filter(Boolean)
      const services = url.searchParams.getAll('service').filter(Boolean)
      const graph = buildCloudGraph(resources, relationships, {
        regions,
        services,
        vpcId: url.searchParams.get('vpc') ?? undefined,
        query: url.searchParams.get('q') ?? undefined,
        includeVolumes: url.searchParams.get('volumes') === '1',
      })
      const vpcs = resources.filter((r) => r.type === 'ec2.vpc').map((v) => ({ id: v.nativeId, name: v.name, region: v.region }))
      return json({ graph, vpcs })
    }
    case 'wa':
      return json({ wa: await latestSnapshot(env, id, 'wa') })
    case 'dr':
      return json({ dr: await latestSnapshot(env, id, 'dr') })
    case 'changes': {
      const scanId = url.searchParams.get('scan')
      const where = ['connection_id = ?']
      const args: unknown[] = [id]
      if (scanId) {
        where.push('scan_id = ?')
        args.push(scanId)
      }
      const kind = url.searchParams.get('kind')
      if (kind) {
        where.push('change_kind = ?')
        args.push(kind)
      }
      const rows = await db
        .prepare(`SELECT id, scan_id, uid, type, change_kind, categories, before, after, paths, at FROM cloud_changes WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ?`)
        .bind(...args, intParam(url, 'limit', 200, 1000))
        .all<Record<string, string | number | null>>()
      return json({
        changes: rows.results.map((r) => ({
          ...r,
          categories: JSON.parse(String(r.categories)),
          paths: JSON.parse(String(r.paths)),
          before: r.before ? JSON.parse(String(r.before)) : null,
          after: r.after ? JSON.parse(String(r.after)) : null,
        })),
      })
    }
    case 'report': {
      await limit(env, `cloud-report:${user.id}`, 30, 3600)
      const [score, wa, dr, findings, costs, scans] = await Promise.all([
        latestSnapshot(env, id, 'security_score'),
        latestSnapshot(env, id, 'wa'),
        latestSnapshot(env, id, 'dr'),
        db
          .prepare(
            "SELECT f.id, f.rule_id, f.severity, f.category, f.result, f.confidence, f.evidence, f.impact, f.first_detected_at, r.name AS resource_name, r.type AS resource_type, r.region AS resource_region, f.resource_uid FROM cloud_findings f LEFT JOIN cloud_resources r ON r.connection_id = f.connection_id AND r.uid = f.resource_uid WHERE f.connection_id = ? AND f.state = 'open'",
          )
          .bind(id)
          .all<Record<string, unknown>>(),
        loadCosts(db, id),
        listScans(db, user.id, id, 1),
      ])
      await audit(db, user.id, 'report_exported', 'success', id)
      return json({
        generatedAt: new Date().toISOString(),
        connection: { label: c.label, awsAccountId: c.awsAccountId, regions: c.regions, profiles: c.profiles },
        scan: scans[0] ?? null,
        summary: score?.data ?? null,
        wellArchitected: wa?.data ?? null,
        disasterRecovery: dr?.data ?? null,
        costs: costs.length ? summarizeCosts(costs, new Date().toISOString().slice(0, 10)) : null,
        findings: findings.results.map((f) => ({ ...f, evidence: JSON.parse(String(f.evidence)), impact: f.impact ? JSON.parse(String(f.impact)) : null })),
      })
    }
    case 'advisor': {
      if (m !== 'POST') throw new CloudError('not_found', 404)
      await limit(env, `cloud-advisor:${user.id}`, 20, 3600)
      const { question } = await body(request, AdvisorQuestion)
      const ctx = await advisorContext(env, id, c.regions)
      await audit(db, user.id, 'advisor_question', 'success', id)
      return json({ answer: await askAdvisor(env, question, ctx) })
    }
  }
  throw new CloudError('not_found', 404)
}

export async function advisorContext(env: CloudEnv, connectionId: string, regions: string[]): Promise<AdvisorContext> {
  const db = env.DB
  const [score, counts, findings, costs] = await Promise.all([
    latestSnapshot<{ scores: Record<string, { score: number | null }>; savings: { monthlyUsd: number; opportunities: number } }>(env, connectionId, 'security_score'),
    db.prepare('SELECT type, COUNT(*) AS n FROM cloud_resources WHERE connection_id = ? GROUP BY type').bind(connectionId).all<{ type: string; n: number }>(),
    db
      .prepare(
        `SELECT f.id, f.rule_id, f.severity, f.category, f.evidence, f.impact, f.resource_uid, r.name, r.type, r.region FROM cloud_findings f LEFT JOIN cloud_resources r ON r.connection_id = f.connection_id AND r.uid = f.resource_uid
         WHERE f.connection_id = ? AND f.state = 'open' ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END LIMIT 40`,
      )
      .bind(connectionId)
      .all<{ id: string; rule_id: string; severity: string; category: string; evidence: string; impact: string | null; resource_uid: string; name: string | null; type: string | null; region: string | null }>(),
    loadCosts(db, connectionId),
  ])
  const cs = costs.length ? summarizeCosts(costs, new Date().toISOString().slice(0, 10)) : null
  return {
    account: { resources: counts.results.reduce((a, r) => a + r.n, 0), regions, byType: Object.fromEntries(counts.results.map((r) => [r.type, r.n])) },
    scores: score ? Object.fromEntries(Object.entries(score.data.scores).map(([k, v]) => [k, v.score])) : {},
    savings: score ? { monthlyUsd: score.data.savings.monthlyUsd, opportunities: score.data.savings.opportunities } : null,
    costs: cs ? { last30: cs.last30, currency: cs.currency, topServices: cs.byService.slice(0, 8).map((s) => ({ service: s.service, amount: s.amount })) } : null,
    findings: findings.results.map((f) => {
      const impact = f.impact ? (JSON.parse(f.impact) as { currentMonthlyUsd: number; proposedMonthlyUsd: number }) : null
      return {
        id: f.id,
        ruleId: f.rule_id,
        severity: f.severity,
        category: f.category,
        resource: (f.name ?? f.resource_uid.split(':').slice(3).join(':')).slice(0, 80),
        resourceType: f.type ?? 'account',
        region: f.region ?? 'global',
        evidence: JSON.parse(f.evidence),
        monthlySavingsUsd: impact ? Math.round((impact.currentMonthlyUsd - impact.proposedMonthlyUsd) * 100) / 100 : null,
      }
    }),
  }
}
