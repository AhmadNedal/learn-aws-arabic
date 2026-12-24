/**
 * Inventory persistence: upserts collected resources, records drift events, reconciles removals.
 * Writes are set-based through json_each so one statement handles hundreds of rows,
 * which keeps every step well under D1's per-invocation query and bound-parameter limits.
 */
import { categorize, changedPaths, diffConfig, type ChangeKind } from '../../src/cloud/drift.ts'
import { canonicalJson, type CloudRelationship, type CloudResource, type JsonValue, sha256Hex } from '../../src/cloud/model.ts'
import type { D1Database, D1PreparedStatement } from '../db.ts'
import { log } from './core.ts'
import { stripForbiddenKeys } from './sensitive.ts'

const CHUNK_BYTES = 400_000

function chunkByBytes<T>(items: T[], size: (t: T) => number): T[][] {
  const chunks: T[][] = []
  let cur: T[] = []
  let bytes = 0
  for (const it of items) {
    const s = size(it)
    if (cur.length && bytes + s > CHUNK_BYTES) {
      chunks.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(it)
    bytes += s
  }
  if (cur.length) chunks.push(cur)
  return chunks
}

interface Row {
  uid: string
  type: string
  service: string
  region: string
  native_id: string
  arn: string | null
  name: string | null
  tags: string
  config: string
  config_hash: string
  source_api: string
}

const UPSERT_RESOURCES = `INSERT INTO cloud_resources (connection_id, uid, type, service, region, native_id, arn, name, tags, config, config_hash, source_api, first_seen_at, last_seen_at, last_scan_id)
  SELECT ?1, json_extract(j.value, '$.uid'), json_extract(j.value, '$.type'), json_extract(j.value, '$.service'), json_extract(j.value, '$.region'), json_extract(j.value, '$.native_id'),
    json_extract(j.value, '$.arn'), json_extract(j.value, '$.name'), json_extract(j.value, '$.tags'), json_extract(j.value, '$.config'), json_extract(j.value, '$.config_hash'), json_extract(j.value, '$.source_api'), ?2, ?2, ?3
  FROM json_each(?4) AS j WHERE true
  ON CONFLICT (connection_id, uid) DO UPDATE SET type = excluded.type, service = excluded.service, region = excluded.region, native_id = excluded.native_id, arn = excluded.arn, name = excluded.name,
    tags = excluded.tags, config = excluded.config, config_hash = excluded.config_hash, source_api = excluded.source_api, last_seen_at = excluded.last_seen_at, last_scan_id = excluded.last_scan_id`

const INSERT_CHANGES = `INSERT OR IGNORE INTO cloud_changes (connection_id, scan_id, uid, type, change_kind, categories, before, after, paths, at)
  SELECT ?1, ?2, json_extract(j.value, '$.uid'), json_extract(j.value, '$.type'), json_extract(j.value, '$.kind'), json_extract(j.value, '$.categories'), json_extract(j.value, '$.before'), json_extract(j.value, '$.after'), json_extract(j.value, '$.paths'), ?3
  FROM json_each(?4) AS j`

const INSERT_RELATIONSHIPS = `INSERT OR REPLACE INTO cloud_relationships (connection_id, from_uid, to_uid, kind, confidence, evidence, collector, region, scan_id)
  SELECT ?1, json_extract(j.value, '$.from'), json_extract(j.value, '$.to'), json_extract(j.value, '$.kind'), json_extract(j.value, '$.confidence'), json_extract(j.value, '$.evidence'), ?2, ?3, ?4
  FROM json_each(?5) AS j`

export interface ChangeRecord {
  uid: string
  type: string
  kind: ChangeKind
  categories: string
  before: string | null
  after: string | null
  paths: string
}

/** The comparable part of a resource: config, tags and name. */
export const comparable = (r: { config: JsonValue; tags: JsonValue; name: string | null }) => ({ config: r.config, tags: r.tags, name: r.name })

export function changeFor(kind: ChangeKind, uid: string, type: string, before: ReturnType<typeof comparable> | null, after: ReturnType<typeof comparable> | null): ChangeRecord {
  const diff = kind === 'modified' ? diffConfig(before as JsonValue, after as JsonValue) : []
  return {
    uid,
    type,
    kind,
    categories: JSON.stringify(kind === 'modified' ? categorize(diff) : ['configuration']),
    before: before ? JSON.stringify(before) : null,
    after: after ? JSON.stringify(after) : null,
    paths: JSON.stringify(changedPaths(diff)),
  }
}

/**
 * Persists the output of one collector stage.
 * `replaceRelationships` is true when the stage completed fully, so previous edges from this collector and region are dropped first.
 */
export async function persistStage(
  db: D1Database,
  p: { connectionId: string; scanId: string; collector: string; stageRegion: string; resources: CloudResource[]; relationships: CloudRelationship[]; replaceRelationships: boolean; recordChanges: boolean },
) {
  const now = Date.now()
  // Deduplicate by uid; the last record wins.
  const byUid = new Map<string, CloudResource>()
  for (const r of p.resources) byUid.set(r.uid, r)
  const resources = [...byUid.values()]
  const rows: Row[] = []
  let stripped = 0
  for (const r of resources) {
    stripped += stripForbiddenKeys(r.config)
    rows.push({
      uid: r.uid,
      type: r.type,
      service: r.service,
      region: r.region,
      native_id: r.nativeId,
      arn: r.arn,
      name: r.name,
      tags: JSON.stringify(r.tags),
      config: JSON.stringify(r.config),
      config_hash: await sha256Hex(canonicalJson(comparable({ config: r.config, tags: r.tags, name: r.name }))),
      source_api: r.sourceApi,
    })
  }

  if (stripped) log.warn('forbidden_keys_stripped', { collector: p.collector, count: stripped })
  const changes: ChangeRecord[] = []
  if (p.recordChanges && rows.length) {
    const existing = new Map<string, string>()
    for (const chunk of chunkByBytes(rows, (r) => r.uid.length + 8)) {
      const res = await db
        .prepare('SELECT uid, config_hash FROM cloud_resources WHERE connection_id = ? AND uid IN (SELECT value FROM json_each(?))')
        .bind(p.connectionId, JSON.stringify(chunk.map((r) => r.uid)))
        .all<{ uid: string; config_hash: string }>()
      for (const e of res.results) existing.set(e.uid, e.config_hash)
    }
    const modified = rows.filter((r) => existing.has(r.uid) && existing.get(r.uid) !== r.config_hash)
    const before = new Map<string, { config: string; tags: string; name: string | null }>()
    for (const chunk of chunkByBytes(modified, (r) => r.uid.length + 8)) {
      const res = await db
        .prepare('SELECT uid, config, tags, name FROM cloud_resources WHERE connection_id = ? AND uid IN (SELECT value FROM json_each(?))')
        .bind(p.connectionId, JSON.stringify(chunk.map((r) => r.uid)))
        .all<{ uid: string; config: string; tags: string; name: string | null }>()
      for (const e of res.results) before.set(e.uid, e)
    }
    for (const r of rows) {
      const after = { config: JSON.parse(r.config), tags: JSON.parse(r.tags), name: r.name }
      if (!existing.has(r.uid)) changes.push(changeFor('added', r.uid, r.type, null, after))
      else if (existing.get(r.uid) !== r.config_hash) {
        const b = before.get(r.uid)
        changes.push(changeFor('modified', r.uid, r.type, b ? { config: JSON.parse(b.config), tags: JSON.parse(b.tags), name: b.name } : null, after))
      }
    }
  }

  const statements: D1PreparedStatement[] = []
  for (const chunk of chunkByBytes(rows, (r) => r.config.length + r.tags.length + 300)) statements.push(db.prepare(UPSERT_RESOURCES).bind(p.connectionId, now, p.scanId, JSON.stringify(chunk)))
  for (const chunk of chunkByBytes(changes, (c) => (c.before?.length ?? 0) + (c.after?.length ?? 0) + 300)) statements.push(db.prepare(INSERT_CHANGES).bind(p.connectionId, p.scanId, now, JSON.stringify(chunk)))
  if (p.replaceRelationships) statements.unshift(db.prepare('DELETE FROM cloud_relationships WHERE connection_id = ? AND collector = ? AND region = ?').bind(p.connectionId, p.collector, p.stageRegion))
  const rels = [...new Map(p.relationships.filter((r) => r.from !== r.to).map((r) => [`${r.from}|${r.to}|${r.kind}`, r])).values()]
  for (const chunk of chunkByBytes(rels, (r) => r.from.length + r.to.length + r.evidence.length + 60))
    statements.push(db.prepare(INSERT_RELATIONSHIPS).bind(p.connectionId, p.collector, p.stageRegion, p.scanId, JSON.stringify(chunk)))
  if (statements.length) await db.batch(statements)
  return { resources: rows.length, changes: changes.length, relationships: rels.length }
}

/**
 * Removes resources that a fully successful stage no longer reports, recording "removed" changes.
 * Stages that failed or were partial keep their previous inventory, so a transient error never looks like a deletion.
 */
export async function reconcileRemovals(db: D1Database, p: { connectionId: string; scanId: string; stages: { region: string; types: string[] }[]; scannedRegions: string[]; recordChanges: boolean }) {
  // One set-based predicate for every (region, type) pair keeps this step at a constant number of D1 queries,
  // however many regions and collectors the scan covered.
  const pairs = JSON.stringify(p.stages.flatMap((s) => s.types.map((t) => ({ r: s.region, t }))))
  const scope = `connection_id = ? AND last_scan_id != ? AND EXISTS (SELECT 1 FROM json_each(?) AS j WHERE json_extract(j.value, '$.r') = cloud_resources.region AND json_extract(j.value, '$.t') = cloud_resources.type)`
  let removed = 0
  if (p.stages.some((s) => s.types.length)) {
    const gone = await db
      .prepare(`SELECT uid, type, config, tags, name FROM cloud_resources WHERE ${scope}`)
      .bind(p.connectionId, p.scanId, pairs)
      .all<{ uid: string; type: string; config: string; tags: string; name: string | null }>()
    removed = gone.results.length
    if (removed) {
      const changes = p.recordChanges ? gone.results.map((g) => changeFor('removed', g.uid, g.type, { config: JSON.parse(g.config), tags: JSON.parse(g.tags), name: g.name }, null)) : []
      const statements: D1PreparedStatement[] = []
      for (const chunk of chunkByBytes(changes, (c) => (c.before?.length ?? 0) + 300)) statements.push(db.prepare(INSERT_CHANGES).bind(p.connectionId, p.scanId, Date.now(), JSON.stringify(chunk)))
      statements.push(db.prepare(`DELETE FROM cloud_resources WHERE ${scope}`).bind(p.connectionId, p.scanId, pairs))
      await db.batch(statements)
    }
  }
  // Regions the user removed from the scan scope are dropped without change events: nothing changed in AWS.
  await db.prepare("DELETE FROM cloud_resources WHERE connection_id = ? AND region != 'global' AND region NOT IN (SELECT value FROM json_each(?))").bind(p.connectionId, JSON.stringify(p.scannedRegions)).run()
  await db.prepare("DELETE FROM cloud_relationships WHERE connection_id = ? AND region != 'global' AND region NOT IN (SELECT value FROM json_each(?))").bind(p.connectionId, JSON.stringify(p.scannedRegions)).run()
  return removed
}

export interface StoredResource extends CloudResource {
  firstSeenAt: number
  lastSeenAt: number
}

interface StoredRow {
  uid: string
  type: string
  service: string
  region: string
  native_id: string
  arn: string | null
  name: string | null
  tags: string
  config: string
  source_api: string
  first_seen_at: number
  last_seen_at: number
}

export function toStoredResource(accountId: string, r: StoredRow): StoredResource {
  return {
    uid: r.uid,
    accountId,
    region: r.region,
    service: r.service,
    type: r.type,
    nativeId: r.native_id,
    arn: r.arn,
    name: r.name,
    tags: JSON.parse(r.tags),
    config: JSON.parse(r.config),
    sourceApi: r.source_api,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
  }
}

export async function loadResources(db: D1Database, connectionId: string, accountId: string): Promise<StoredResource[]> {
  const rows = await db
    .prepare('SELECT uid, type, service, region, native_id, arn, name, tags, config, source_api, first_seen_at, last_seen_at FROM cloud_resources WHERE connection_id = ?')
    .bind(connectionId)
    .all<StoredRow>()
  return rows.results.map((r) => toStoredResource(accountId, r))
}

export async function loadRelationships(db: D1Database, connectionId: string): Promise<CloudRelationship[]> {
  const rows = await db
    .prepare('SELECT from_uid, to_uid, kind, confidence, evidence FROM cloud_relationships WHERE connection_id = ?')
    .bind(connectionId)
    .all<{ from_uid: string; to_uid: string; kind: CloudRelationship['kind']; confidence: CloudRelationship['confidence']; evidence: string }>()
  return rows.results.map((r) => ({ from: r.from_uid, to: r.to_uid, kind: r.kind, confidence: r.confidence, evidence: r.evidence }))
}
