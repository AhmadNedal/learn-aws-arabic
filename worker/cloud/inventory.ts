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

/** Rows per persistence batch. Each batch holds one chunk's change events and upserts, so memory and bound-parameter size stay bounded. */
export const PERSIST_CHUNK_ROWS = 500

const SELECT_PREVIOUS = `SELECT r.uid, r.config_hash, CASE WHEN r.config_hash != json_extract(j.value, '$.h') THEN r.config END AS config,
    CASE WHEN r.config_hash != json_extract(j.value, '$.h') THEN r.tags END AS tags, r.name
  FROM json_each(?2) AS j CROSS JOIN cloud_resources r ON r.connection_id = ?1 AND r.uid = json_extract(j.value, '$.u')`

/**
 * Persists the output of one collector stage in bounded chunks.
 *
 * Each chunk is one atomic D1 batch that holds both the chunk's change events and its resource upserts, so a step that is
 * interrupted and retried resumes correctly: a chunk that was written has its events, and a chunk that was not has neither
 * (change detection compares against the stored hash, so a written chunk produces no second event; events are also unique).
 *
 * Relationships use mark and sweep instead of delete-then-insert: edges are upserted with this scan's ID, and only when the
 * stage completed fully are this collector's older edges in this region removed. An interrupted stage therefore never
 * leaves fewer edges than before, only stale extras until the sweep runs.
 */
export async function persistStage(
  db: D1Database,
  p: {
    connectionId: string
    scanId: string
    collector: string
    stageRegion: string
    resources: CloudResource[]
    relationships: CloudRelationship[]
    replaceRelationships: boolean
    recordChanges: boolean
    chunkRows?: number
  },
) {
  const now = Date.now()
  const chunkRows = p.chunkRows ?? PERSIST_CHUNK_ROWS
  // Deduplicate by uid; the last record wins (index of the last occurrence, no copy of the records).
  const last = new Map<string, number>()
  p.resources.forEach((r, i) => last.set(r.uid, i))
  const order = [...last.values()].sort((a, b) => a - b)
  let stripped = 0
  let written = 0
  let changeCount = 0
  for (let start = 0; start < order.length; start += chunkRows) {
    const rows: Row[] = []
    for (const idx of order.slice(start, start + chunkRows)) {
      const r = p.resources[idx]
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
    const changes: ChangeRecord[] = []
    if (p.recordChanges) {
      // One query returns the stored hash of every row in the chunk, and the previous config only where it changed.
      const prev = await db
        .prepare(SELECT_PREVIOUS)
        .bind(p.connectionId, JSON.stringify(rows.map((r) => ({ u: r.uid, h: r.config_hash }))))
        .all<{ uid: string; config_hash: string; config: string | null; tags: string | null; name: string | null }>()
      const before = new Map(prev.results.map((e) => [e.uid, e]))
      for (const r of rows) {
        const b = before.get(r.uid)
        if (b && b.config_hash === r.config_hash) continue
        const after = { config: JSON.parse(r.config), tags: JSON.parse(r.tags), name: r.name }
        if (!b) changes.push(changeFor('added', r.uid, r.type, null, after))
        else changes.push(changeFor('modified', r.uid, r.type, b.config !== null && b.tags !== null ? { config: JSON.parse(b.config), tags: JSON.parse(b.tags), name: b.name } : null, after))
      }
    }
    const statements: D1PreparedStatement[] = []
    for (const chunk of chunkByBytes(changes, (c) => (c.before?.length ?? 0) + (c.after?.length ?? 0) + 300)) statements.push(db.prepare(INSERT_CHANGES).bind(p.connectionId, p.scanId, now, JSON.stringify(chunk)))
    for (const chunk of chunkByBytes(rows, (r) => r.config.length + r.tags.length + 300)) statements.push(db.prepare(UPSERT_RESOURCES).bind(p.connectionId, now, p.scanId, JSON.stringify(chunk)))
    await db.batch(statements)
    written += rows.length
    changeCount += changes.length
  }
  if (stripped) log.warn('forbidden_keys_stripped', { collector: p.collector, count: stripped })

  const unique = new Map<string, CloudRelationship>()
  for (const r of p.relationships) if (r.from !== r.to) unique.set(`${r.from}|${r.to}|${r.kind}`, r)
  const rels = [...unique.values()]
  unique.clear()
  for (let start = 0; start < rels.length; start += chunkRows * 4) {
    const statements = chunkByBytes(rels.slice(start, start + chunkRows * 4), (r) => r.from.length + r.to.length + r.evidence.length + 60).map((chunk) =>
      db.prepare(INSERT_RELATIONSHIPS).bind(p.connectionId, p.collector, p.stageRegion, p.scanId, JSON.stringify(chunk)),
    )
    if (statements.length) await db.batch(statements)
  }
  if (p.replaceRelationships) await db.prepare('DELETE FROM cloud_relationships WHERE connection_id = ? AND collector = ? AND region = ? AND scan_id != ?').bind(p.connectionId, p.collector, p.stageRegion, p.scanId).run()
  return { resources: written, changes: changeCount, relationships: rels.length }
}

/**
 * Removes resources that a fully successful stage no longer reports, recording "removed" changes.
 * Stages that failed or were partial keep their previous inventory, so a transient error never looks like a deletion.
 */
export async function reconcileRemovals(db: D1Database, p: { connectionId: string; scanId: string; stages: { region: string; types: string[] }[]; scannedRegions: string[]; recordChanges: boolean; chunkRows?: number }) {
  // One set-based predicate for every (region, type) pair keeps each query independent of how many regions and
  // collectors the scan covered. Removals are processed in chunks: each chunk's "removed" events and deletes are one
  // atomic batch, and deleted rows drop out of the next read, so a mass deletion never loads every removed config at once.
  const pairs = JSON.stringify(p.stages.flatMap((s) => s.types.map((t) => ({ r: s.region, t }))))
  const scope = `connection_id = ? AND last_scan_id != ? AND EXISTS (SELECT 1 FROM json_each(?) AS j WHERE json_extract(j.value, '$.r') = cloud_resources.region AND json_extract(j.value, '$.t') = cloud_resources.type)`
  const size = p.chunkRows ?? PERSIST_CHUNK_ROWS
  let removed = 0
  if (p.stages.some((s) => s.types.length)) {
    for (;;) {
      const gone = await db
        .prepare(`SELECT uid, type, config, tags, name FROM cloud_resources WHERE ${scope} ORDER BY uid LIMIT ?`)
        .bind(p.connectionId, p.scanId, pairs, size)
        .all<{ uid: string; type: string; config: string; tags: string; name: string | null }>()
      if (!gone.results.length) break
      const changes = p.recordChanges ? gone.results.map((g) => changeFor('removed', g.uid, g.type, { config: JSON.parse(g.config), tags: JSON.parse(g.tags), name: g.name }, null)) : []
      const statements: D1PreparedStatement[] = []
      for (const chunk of chunkByBytes(changes, (c) => (c.before?.length ?? 0) + 300)) statements.push(db.prepare(INSERT_CHANGES).bind(p.connectionId, p.scanId, Date.now(), JSON.stringify(chunk)))
      statements.push(db.prepare('DELETE FROM cloud_resources WHERE connection_id = ? AND uid IN (SELECT value FROM json_each(?))').bind(p.connectionId, JSON.stringify(gone.results.map((g) => g.uid))))
      await db.batch(statements)
      removed += gone.results.length
      if (gone.results.length < size) break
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

/** Rows per page when inventory is read back; pages keep each D1 result and its raw strings bounded. */
export const LOAD_PAGE_ROWS = 1000

/**
 * Reads stored inventory page by page in uid order (deterministic, independent of insertion order).
 * The returned list still holds every matching resource: rule evaluation needs cross-resource lookups.
 * `region` and `types` narrow the read in SQL so callers that need a subset never load the whole inventory.
 */
export async function loadResources(db: D1Database, connectionId: string, accountId: string, opts: { region?: string; types?: string[]; pageSize?: number } = {}): Promise<StoredResource[]> {
  const out: StoredResource[] = []
  const size = opts.pageSize ?? LOAD_PAGE_ROWS
  // Bound parameters must match the placeholders exactly (D1 rejects extra bindings), so both are built together.
  const where = ['connection_id = ?', 'uid > ?']
  const extra: unknown[] = []
  if (opts.region) {
    where.push('region = ?')
    extra.push(opts.region)
  }
  if (opts.types) {
    where.push('type IN (SELECT value FROM json_each(?))')
    extra.push(JSON.stringify(opts.types))
  }
  const sql = `SELECT uid, type, service, region, native_id, arn, name, tags, config, source_api, first_seen_at, last_seen_at FROM cloud_resources WHERE ${where.join(' AND ')} ORDER BY uid LIMIT ?`
  let after = ''
  for (;;) {
    const page = await db
      .prepare(sql)
      .bind(connectionId, after, ...extra, size)
      .all<StoredRow>()
    for (const r of page.results) out.push(toStoredResource(accountId, r))
    if (page.results.length < size) return out
    after = page.results[page.results.length - 1].uid
  }
}

/**
 * Reads relationships page by page. When `uids` is given, endpoint strings are shared with the resource objects and
 * repeated kind, confidence and evidence values are interned, so edges cost little more than their pointers.
 */
export async function loadRelationships(db: D1Database, connectionId: string, opts: { uids?: Map<string, string>; pageSize?: number } = {}): Promise<CloudRelationship[]> {
  const out: CloudRelationship[] = []
  const size = opts.pageSize ?? LOAD_PAGE_ROWS * 2
  const pool = new Map<string, string>()
  const intern = (s: string) => {
    const v = pool.get(s)
    if (v !== undefined) return v
    pool.set(s, s)
    return s
  }
  const id = (s: string) => opts.uids?.get(s) ?? s
  let cursor = { f: '', t: '', k: '' }
  for (;;) {
    const page = await db
      .prepare('SELECT from_uid, to_uid, kind, confidence, evidence FROM cloud_relationships WHERE connection_id = ?1 AND (from_uid, to_uid, kind) > (?2, ?3, ?4) ORDER BY from_uid, to_uid, kind LIMIT ?5')
      .bind(connectionId, cursor.f, cursor.t, cursor.k, size)
      .all<{ from_uid: string; to_uid: string; kind: CloudRelationship['kind']; confidence: CloudRelationship['confidence']; evidence: string }>()
    for (const r of page.results)
      out.push({ from: id(r.from_uid), to: id(r.to_uid), kind: intern(r.kind) as CloudRelationship['kind'], confidence: intern(r.confidence) as CloudRelationship['confidence'], evidence: intern(r.evidence) })
    if (page.results.length < size) return out
    const l = page.results[page.results.length - 1]
    cursor = { f: l.from_uid, t: l.to_uid, k: l.kind }
  }
}
