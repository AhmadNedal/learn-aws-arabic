/**
 * Runs the rule engine over stored inventory and persists findings with their lifecycle:
 * open -> resolved when the check passes or the resource disappears, resolved -> open (reopened) when it fails again.
 * Findings are never resolved because data was missing.
 */
import { buildCloudGraph } from '../../src/cloud/architecture.ts'
import { assessDr, assessWellArchitected } from '../../src/cloud/assessment.ts'
import { aggregateSavings, categoryScores, isFinding, runRules, SCORE_METHOD } from '../../src/cloud/engine.ts'
import { summarizeCosts } from '../../src/cloud/analytics.ts'
import type { PermissionProfile } from '../../src/cloud/model.ts'
import type { RuleResult } from '../../src/cloud/rules/types.ts'
import type { D1Database, D1PreparedStatement } from '../db.ts'
import { newId } from './core.ts'
import { loadRelationships, loadResources } from './inventory.ts'
import { loadCosts, loadMetrics } from './telemetry.ts'

interface ExistingFinding {
  id: string
  rule_id: string
  resource_uid: string
  state: 'open' | 'resolved'
  severity: string
}

export interface AnalysisInput {
  connectionId: string
  accountId: string
  scanId: string
  profiles: PermissionProfile[]
  regions: string[]
  collectedTypes: string[]
  /** Types whose every collecting stage fully succeeded. Defaults to collectedTypes. */
  completeTypes?: string[]
  metricsCollected: boolean
  costsCollected: boolean
  now?: number
}

export async function runAnalysis(db: D1Database, p: AnalysisInput) {
  const now = p.now ?? Date.now()
  const [resources, relationships, metrics, costs] = await Promise.all([
    loadResources(db, p.connectionId, p.accountId),
    loadRelationships(db, p.connectionId),
    loadMetrics(db, p.connectionId),
    loadCosts(db, p.connectionId),
  ])
  const { results, stats } = runRules({
    accountId: p.accountId,
    profiles: p.profiles,
    regions: p.regions,
    resources,
    relationships,
    metrics,
    costs,
    metricsCollected: p.metricsCollected && metrics.length > 0,
    costsCollected: p.costsCollected && costs.length > 0,
    collectedTypes: p.collectedTypes,
    completeTypes: p.completeTypes ?? p.collectedTypes,
    now,
  })

  const existing = await db.prepare('SELECT id, rule_id, resource_uid, state, severity FROM cloud_findings WHERE connection_id = ?').bind(p.connectionId).all<ExistingFinding>()
  const byKey = new Map(existing.results.map((f) => [`${f.rule_id}|${f.resource_uid}`, f]))
  const resultByKey = new Map(results.map((r) => [`${r.ruleId}|${r.resourceUid}`, r]))
  const inventory = new Set(resources.map((r) => r.uid))

  const upserts: Record<string, unknown>[] = []
  const events: { finding_id: string; event: string; detail: string | null }[] = []
  for (const r of results.filter(isFinding)) {
    const key = `${r.ruleId}|${r.resourceUid}`
    const prev = byKey.get(key)
    const id = prev?.id ?? newId()
    upserts.push({
      id,
      rule_id: r.ruleId,
      rule_version: r.ruleVersion,
      resource_uid: r.resourceUid,
      category: r.category,
      severity: r.severity,
      confidence: r.confidence,
      result: r.status,
      evidence: JSON.stringify(r.evidence),
      impact: r.impact ? JSON.stringify(r.impact) : null,
    })
    if (!prev) events.push({ finding_id: id, event: 'opened', detail: null })
    else if (prev.state === 'resolved') events.push({ finding_id: id, event: 'reopened', detail: null })
  }
  const resolve: string[] = []
  for (const f of existing.results) {
    if (f.state !== 'open') continue
    const cur = resultByKey.get(`${f.rule_id}|${f.resource_uid}`)
    const gone = !inventory.has(f.resource_uid) && !f.resource_uid.includes(':account:')
    if ((cur && (cur.status === 'passed' || cur.status === 'not_applicable')) || (!cur && gone)) {
      resolve.push(f.id)
      events.push({ finding_id: f.id, event: 'resolved', detail: gone ? 'resource_removed' : null })
    }
  }

  const stmts: D1PreparedStatement[] = []
  for (let i = 0; i < upserts.length; i += 300) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO cloud_findings (id, connection_id, rule_id, rule_version, resource_uid, category, severity, confidence, result, state, evidence, impact, first_detected_at, last_detected_at, resolved_at, last_scan_id)
           SELECT json_extract(j.value, '$.id'), ?1, json_extract(j.value, '$.rule_id'), json_extract(j.value, '$.rule_version'), json_extract(j.value, '$.resource_uid'), json_extract(j.value, '$.category'), json_extract(j.value, '$.severity'),
             json_extract(j.value, '$.confidence'), json_extract(j.value, '$.result'), 'open', json_extract(j.value, '$.evidence'), json_extract(j.value, '$.impact'), ?2, ?2, NULL, ?3
           FROM json_each(?4) AS j WHERE true
           ON CONFLICT (connection_id, rule_id, resource_uid) DO UPDATE SET rule_version = excluded.rule_version, category = excluded.category, severity = excluded.severity, confidence = excluded.confidence, result = excluded.result,
             state = 'open', evidence = excluded.evidence, impact = excluded.impact, last_detected_at = excluded.last_detected_at, resolved_at = NULL, last_scan_id = excluded.last_scan_id`,
        )
        .bind(p.connectionId, now, p.scanId, JSON.stringify(upserts.slice(i, i + 300))),
    )
  }
  if (resolve.length)
    stmts.push(db.prepare("UPDATE cloud_findings SET state = 'resolved', resolved_at = ? WHERE connection_id = ? AND id IN (SELECT value FROM json_each(?))").bind(now, p.connectionId, JSON.stringify(resolve)))
  for (let i = 0; i < events.length; i += 500) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO cloud_finding_events (finding_id, scan_id, event, detail, at) SELECT json_extract(j.value, '$.finding_id'), ?1, json_extract(j.value, '$.event'), json_extract(j.value, '$.detail'), ?2 FROM json_each(?3) AS j`,
        )
        .bind(p.scanId, now, JSON.stringify(events.slice(i, i + 500))),
    )
  }
  stmts.push(
    db
      .prepare(
        `INSERT OR REPLACE INTO cloud_rule_stats (scan_id, rule_id, passed, failed, needs_review, not_applicable, insufficient_data, unsupported)
         SELECT ?1, json_extract(j.value, '$.ruleId'), json_extract(j.value, '$.counts.passed'), json_extract(j.value, '$.counts.failed'), json_extract(j.value, '$.counts.needs_review'),
           json_extract(j.value, '$.counts.not_applicable'), json_extract(j.value, '$.counts.insufficient_data'), json_extract(j.value, '$.counts.unsupported') FROM json_each(?2) AS j`,
      )
      .bind(p.scanId, JSON.stringify(stats)),
  )

  const findings = results.filter(isFinding)
  const costSummary = costs.length ? summarizeCosts(costs, new Date(now).toISOString().slice(0, 10)) : null
  const scores = categoryScores(results)
  const savings = aggregateSavings(findings, costSummary?.monthlySpendByService)
  const dataGaps = { insufficientData: results.filter((r) => r.status === 'insufficient_data').length, unsupported: results.filter((r) => r.status === 'unsupported').length }
  const wa = assessWellArchitected(results)
  const graph = buildCloudGraph(resources, relationships, { maxNodes: 400 })
  const dr = assessDr(resources)
  const summary = {
    scores,
    securityScore: scores.security.score,
    method: SCORE_METHOD,
    savings,
    findings: { total: findings.length, bySeverity: countBy(findings, (f) => f.severity), byCategory: countBy(findings, (f) => f.category) },
    resources: resources.length,
    rulesEvaluated: wa.rulesEvaluated,
    dataGaps,
  }
  const snap = (kind: string, data: unknown) =>
    db
      .prepare(
        'INSERT INTO cloud_snapshots (id, connection_id, scan_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (connection_id, scan_id, kind) DO UPDATE SET data = excluded.data, created_at = excluded.created_at',
      )
      .bind(newId(), p.connectionId, p.scanId, kind, JSON.stringify(data), now)
  stmts.push(snap('security_score', summary), snap('wa', wa), snap('architecture', graph), snap('dr', dr))
  // Keep the 30 most recent snapshots of each kind.
  stmts.push(
    db
      .prepare(
        'DELETE FROM cloud_snapshots WHERE connection_id = ? AND id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY created_at DESC) AS rn FROM cloud_snapshots WHERE connection_id = ?) WHERE rn > 30)',
      )
      .bind(p.connectionId, p.connectionId),
  )
  await db.batch(stmts)
  return { findings: findings.length, opened: events.filter((e) => e.event !== 'resolved').length, resolved: resolve.length, summary, results }
}

function countBy<T>(items: T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) out[key(i)] = (out[key(i)] ?? 0) + 1
  return out
}

export type { RuleResult }
