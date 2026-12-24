/**
 * Runs the rule engine over stored inventory and persists findings with their lifecycle:
 * open -> resolved when the check passes or the resource disappears, resolved -> open (reopened) when it fails again.
 * Findings are never resolved because data was missing.
 *
 * Memory: the inventory (resources and relationships) is held once, because rules make cross-resource lookups.
 * Everything else is bounded: results are streamed from the engine into accumulators (scores, Well-Architected,
 * savings, counts) and never collected into a list; findings are written in chunks of FINDING_CHUNK; existing findings
 * are never loaded as a whole, the lifecycle is resolved in SQL per chunk and stale open findings are read in pages.
 */
import { buildCloudGraph } from '../../src/cloud/architecture.ts'
import { assessDr, WaAccumulator } from '../../src/cloud/assessment.ts'
import { accountResource, buildContext, CATEGORIES_LIST, evaluateOne, isFinding, iterateRules, RULE_BY_ID, ruleTargets, SavingsAccumulator, ScoreAccumulator, SCORE_METHOD, type RuleStat } from '../../src/cloud/engine.ts'
import { summarizeCosts } from '../../src/cloud/analytics.ts'
import type { Category, PermissionProfile } from '../../src/cloud/model.ts'
import type { RuleResult } from '../../src/cloud/rules/types.ts'
import type { D1Database } from '../db.ts'
import { newId } from './core.ts'
import { loadRelationships, loadResources } from './inventory.ts'
import { loadCosts, loadMetrics } from './telemetry.ts'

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
  /** Findings per write batch, and stale findings per page (tests use small values). */
  chunk?: number
  /** Rows per inventory read page (tests use small values). */
  pageRows?: number
}

/** Findings written per D1 batch at most. */
export const FINDING_CHUNK = 1000
/** A chunk is also flushed at this JSON size, like inventory persistence, so one bound value stays far below D1's per-value limit. */
export const FINDING_CHUNK_BYTES = 400_000

// Lifecycle events are derived in SQL inside the same atomic batch as the upsert, so a retried chunk never produces a
// second event (events are also unique per finding, scan and event). Reopened: the stored finding was resolved before
// the upsert. Opened: after the upsert the row carries the freshly generated ID, which only a new insert can have.
const INSERT_REOPEN_EVENTS = `INSERT OR IGNORE INTO cloud_finding_events (finding_id, scan_id, event, detail, at)
  SELECT f.id, ?2, 'reopened', NULL, ?3
  FROM json_each(?4) AS j CROSS JOIN cloud_findings f ON f.connection_id = ?1 AND f.rule_id = json_extract(j.value, '$.rule_id') AND f.resource_uid = json_extract(j.value, '$.resource_uid')
  WHERE f.state = 'resolved'`

const INSERT_OPEN_EVENTS = `INSERT OR IGNORE INTO cloud_finding_events (finding_id, scan_id, event, detail, at)
  SELECT f.id, ?2, 'opened', NULL, ?3 FROM json_each(?4) AS j CROSS JOIN cloud_findings f ON f.id = json_extract(j.value, '$.id') AND f.connection_id = ?1`

const UPSERT_FINDINGS = `INSERT INTO cloud_findings (id, connection_id, rule_id, rule_version, resource_uid, category, severity, confidence, result, state, evidence, impact, first_detected_at, last_detected_at, resolved_at, last_scan_id)
  SELECT json_extract(j.value, '$.id'), ?1, json_extract(j.value, '$.rule_id'), json_extract(j.value, '$.rule_version'), json_extract(j.value, '$.resource_uid'), json_extract(j.value, '$.category'), json_extract(j.value, '$.severity'),
    json_extract(j.value, '$.confidence'), json_extract(j.value, '$.result'), 'open', json_extract(j.value, '$.evidence'), json_extract(j.value, '$.impact'), ?2, ?2, NULL, ?3
  FROM json_each(?4) AS j WHERE true
  ON CONFLICT (connection_id, rule_id, resource_uid) DO UPDATE SET rule_version = excluded.rule_version, category = excluded.category, severity = excluded.severity, confidence = excluded.confidence, result = excluded.result,
    state = 'open', evidence = excluded.evidence, impact = excluded.impact, last_detected_at = excluded.last_detected_at, resolved_at = NULL, last_scan_id = excluded.last_scan_id`

export async function runAnalysis(db: D1Database, p: AnalysisInput) {
  const now = p.now ?? Date.now()
  const chunk = p.chunk ?? FINDING_CHUNK
  const resources = await loadResources(db, p.connectionId, p.accountId, { pageSize: p.pageRows })
  const uids = new Map(resources.map((r) => [r.uid, r.uid]))
  const relationships = await loadRelationships(db, p.connectionId, { uids, pageSize: p.pageRows })
  uids.clear()
  const [metrics, costs] = await Promise.all([loadMetrics(db, p.connectionId), loadCosts(db, p.connectionId)])
  const ctx = buildContext({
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

  // Streaming aggregation: nothing below grows with the number of results except the current write chunk.
  const scores = new Map<Category, ScoreAccumulator>(CATEGORIES_LIST.map((c) => [c, new ScoreAccumulator()]))
  const wa = new WaAccumulator()
  const savingsAcc = new SavingsAccumulator()
  const bySeverity: Record<string, number> = {}
  const byCategory: Record<string, number> = {}
  const dataGaps = { insufficientData: 0, unsupported: 0 }
  let findingCount = 0
  const stats: RuleStat[] = []
  let pending: RuleResult[] = []
  let pendingBytes = 0

  const flush = async () => {
    if (!pending.length) return
    const rows = JSON.stringify(
      pending.map((r) => ({
        id: newId(),
        rule_id: r.ruleId,
        rule_version: r.ruleVersion,
        resource_uid: r.resourceUid,
        category: r.category,
        severity: r.severity,
        confidence: r.confidence,
        result: r.status,
        evidence: JSON.stringify(r.evidence),
        impact: r.impact ? JSON.stringify(r.impact) : null,
      })),
    )
    pending = []
    pendingBytes = 0
    await db.batch([
      db.prepare(INSERT_REOPEN_EVENTS).bind(p.connectionId, p.scanId, now, rows),
      db.prepare(UPSERT_FINDINGS).bind(p.connectionId, now, p.scanId, rows),
      db.prepare(INSERT_OPEN_EVENTS).bind(p.connectionId, p.scanId, now, rows),
    ])
  }

  for (const r of iterateRules(ctx, stats)) {
    scores.get(r.category)?.add(r)
    wa.add(r)
    if (r.status === 'insufficient_data') dataGaps.insufficientData++
    else if (r.status === 'unsupported') dataGaps.unsupported++
    if (!isFinding(r)) continue
    findingCount++
    bySeverity[r.severity] = (bySeverity[r.severity] ?? 0) + 1
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1
    savingsAcc.add(r)
    pending.push(r)
    // Size estimate of the row's JSON: evidence and impact dominate; ids, rule and uid add a few hundred bytes.
    pendingBytes += JSON.stringify(r.evidence).length + (r.impact ? JSON.stringify(r.impact).length : 0) + r.resourceUid.length + 300
    if (pending.length >= chunk || pendingBytes >= FINDING_CHUNK_BYTES) await flush()
  }
  await flush()

  // Lifecycle: open findings not refreshed by this scan are resolved when their check now passes or is not applicable,
  // or when the resource is gone. The current outcome is recomputed for each candidate (rules are pure), so no list of
  // passed results is kept. Pages use keyset pagination on id.
  const account = accountResource(p.accountId)
  let resolved = 0
  for (let after = ''; ;) {
    const page = await db
      .prepare("SELECT id, rule_id, resource_uid FROM cloud_findings WHERE connection_id = ? AND state = 'open' AND last_scan_id != ? AND id > ? ORDER BY id LIMIT ?")
      .bind(p.connectionId, p.scanId, after, chunk)
      .all<{ id: string; rule_id: string; resource_uid: string }>()
    const events: { finding_id: string; event: string; detail: string | null }[] = []
    for (const f of page.results) {
      const target = f.resource_uid === account.uid ? account : ctx.byUid(f.resource_uid)
      const gone = !target && !f.resource_uid.includes(':account:')
      const rule = RULE_BY_ID.get(f.rule_id)
      const cur = rule && target && ruleTargets(rule, target) ? evaluateOne(rule, target, ctx) : null
      if ((cur && (cur.status === 'passed' || cur.status === 'not_applicable')) || (!cur && gone)) events.push({ finding_id: f.id, event: 'resolved', detail: gone ? 'resource_removed' : null })
    }
    if (events.length) {
      const ids = JSON.stringify(events.map((e) => e.finding_id))
      await db.batch([
        db.prepare("UPDATE cloud_findings SET state = 'resolved', resolved_at = ? WHERE connection_id = ? AND id IN (SELECT value FROM json_each(?))").bind(now, p.connectionId, ids),
        db
          .prepare(
            `INSERT OR IGNORE INTO cloud_finding_events (finding_id, scan_id, event, detail, at) SELECT json_extract(j.value, '$.finding_id'), ?1, json_extract(j.value, '$.event'), json_extract(j.value, '$.detail'), ?2 FROM json_each(?3) AS j`,
          )
          .bind(p.scanId, now, JSON.stringify(events)),
      ])
      resolved += events.length
    }
    if (page.results.length < chunk) break
    after = page.results[page.results.length - 1].id
  }

  const costSummary = costs.length ? summarizeCosts(costs, new Date(now).toISOString().slice(0, 10)) : null
  const categoryScores = Object.fromEntries(CATEGORIES_LIST.map((c) => [c, scores.get(c)!.result()])) as Record<Category, ReturnType<ScoreAccumulator['result']>>
  const savings = savingsAcc.result(costSummary?.monthlySpendByService)
  const waResult = wa.result()
  const graph = buildCloudGraph(resources, relationships, { maxNodes: 400 })
  const dr = assessDr(resources)
  const summary = {
    scores: categoryScores,
    securityScore: categoryScores.security.score,
    method: SCORE_METHOD,
    savings,
    findings: { total: findingCount, bySeverity, byCategory },
    resources: resources.length,
    rulesEvaluated: waResult.rulesEvaluated,
    dataGaps,
  }
  const snap = (kind: string, data: unknown) =>
    db
      .prepare(
        'INSERT INTO cloud_snapshots (id, connection_id, scan_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (connection_id, scan_id, kind) DO UPDATE SET data = excluded.data, created_at = excluded.created_at',
      )
      .bind(newId(), p.connectionId, p.scanId, kind, JSON.stringify(data), now)
  await db.batch([
    db
      .prepare(
        `INSERT OR REPLACE INTO cloud_rule_stats (scan_id, rule_id, passed, failed, needs_review, not_applicable, insufficient_data, unsupported)
         SELECT ?1, json_extract(j.value, '$.ruleId'), json_extract(j.value, '$.counts.passed'), json_extract(j.value, '$.counts.failed'), json_extract(j.value, '$.counts.needs_review'),
           json_extract(j.value, '$.counts.not_applicable'), json_extract(j.value, '$.counts.insufficient_data'), json_extract(j.value, '$.counts.unsupported') FROM json_each(?2) AS j`,
      )
      .bind(p.scanId, JSON.stringify(stats)),
    snap('security_score', summary),
    snap('wa', waResult),
    snap('architecture', graph),
    snap('dr', dr),
    // Keep the 30 most recent snapshots of each kind.
    db
      .prepare(
        'DELETE FROM cloud_snapshots WHERE connection_id = ? AND id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY created_at DESC) AS rn FROM cloud_snapshots WHERE connection_id = ?) WHERE rn > 30)',
      )
      .bind(p.connectionId, p.connectionId),
  ])
  // Counted from the event table, so a retried step reports the same numbers as a single run.
  const counts = await db
    .prepare("SELECT SUM(event IN ('opened', 'reopened')) AS opened, SUM(event = 'resolved') AS resolved FROM cloud_finding_events WHERE scan_id = ?")
    .bind(p.scanId)
    .first<{ opened: number | null; resolved: number | null }>()
  return { findings: findingCount, opened: counts?.opened ?? 0, resolved: counts?.resolved ?? resolved, summary }
}
