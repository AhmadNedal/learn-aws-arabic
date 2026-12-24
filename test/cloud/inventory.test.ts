import { describe, expect, it } from 'vitest'
import { MIGRATIONS, runMigrations } from '../../worker/cloud/migrations.ts'
import { loadResources, persistStage, reconcileRemovals } from '../../worker/cloud/inventory.ts'
import { ACCOUNT, migratedDb, res } from '../helpers/fixtures.ts'

async function seedConnection(db: Awaited<ReturnType<typeof migratedDb>>) {
  await db
    .prepare(
      "INSERT INTO cloud_connections (id, user_id, label, external_id, status, profiles, template_version, created_at, updated_at, aws_account_id) VALUES ('c1', 'user-a', 'x', 'ext-1', 'active', '[\"basic\"]', 1, 0, 0, ?)",
    )
    .bind(ACCOUNT)
    .run()
  for (const s of ['s1', 's2']) await db.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, requested_by, created_at) VALUES (?, 'c1', 'running', 'collecting', 'user-a', 0)").bind(s).run()
}

describe('migrations', () => {
  it('applies every migration once and is idempotent', async () => {
    const db = await migratedDb()
    const again = await runMigrations(db)
    expect(again).toEqual([])
    const rows = await db.prepare('SELECT version FROM schema_migrations ORDER BY version').all<{ version: number }>()
    expect(rows.results.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version))
  })

  it('cascades connection deletion to inventory rows', async () => {
    const db = await migratedDb()
    await seedConnection(db)
    await persistStage(db, {
      connectionId: 'c1',
      scanId: 's1',
      collector: 'ec2-compute',
      stageRegion: 'us-east-1',
      resources: [res('ec2.instance', 'i-1', { a: 1 })],
      relationships: [],
      replaceRelationships: true,
      recordChanges: false,
    })
    await db.prepare("DELETE FROM users WHERE id = 'user-a'").run()
    for (const t of ['cloud_connections', 'cloud_scans', 'cloud_resources']) {
      const n = await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>()
      expect(n?.n, t).toBe(0)
    }
  })
})

describe('inventory persistence', () => {
  it('upserts resources, records drift and reconciles removals', async () => {
    const db = await migratedDb()
    await seedConnection(db)
    const base = { connectionId: 'c1', collector: 'ec2-compute', stageRegion: 'us-east-1', relationships: [], replaceRelationships: true }
    await persistStage(db, { ...base, scanId: 's1', resources: [res('ec2.instance', 'i-1', { instanceType: 't3.micro' }), res('ec2.instance', 'i-2', { instanceType: 't3.small' })], recordChanges: false })
    let changes = await db.prepare('SELECT COUNT(*) AS n FROM cloud_changes').first<{ n: number }>()
    expect(changes?.n).toBe(0)

    await persistStage(db, { ...base, scanId: 's2', resources: [res('ec2.instance', 'i-1', { instanceType: 't3.large' }), res('ec2.instance', 'i-3', { instanceType: 't3.micro' })], recordChanges: true })
    const removed = await reconcileRemovals(db, { connectionId: 'c1', scanId: 's2', stages: [{ region: 'us-east-1', types: ['ec2.instance'] }], scannedRegions: ['us-east-1'], recordChanges: true })
    expect(removed).toBe(1)
    const rows = await db.prepare('SELECT uid, change_kind, categories, paths FROM cloud_changes ORDER BY change_kind').all<{ uid: string; change_kind: string; categories: string; paths: string }>()
    expect(rows.results.map((r) => r.change_kind)).toEqual(['added', 'modified', 'removed'])
    const mod = rows.results.find((r) => r.change_kind === 'modified')!
    expect(JSON.parse(mod.paths)).toEqual(['config.instanceType'])
    expect(JSON.parse(mod.categories)).toEqual(['cost'])
    const inv = await loadResources(db, 'c1', ACCOUNT)
    expect(inv.map((r) => r.nativeId).sort()).toEqual(['i-1', 'i-3'])
    changes = await db.prepare('SELECT COUNT(*) AS n FROM cloud_changes').first<{ n: number }>()
    expect(changes?.n).toBe(3)
  })

  it('handles large batches in few statements and survives hostile strings', async () => {
    const db = await migratedDb()
    await seedConnection(db)
    const many = Array.from({ length: 1200 }, (_, i) => res('ec2.instance', `i-${i}`, { note: "x'); DROP TABLE cloud_resources; --", n: i }, { name: `'"; DELETE FROM users; --${i}` }))
    const r = await persistStage(db, { connectionId: 'c1', scanId: 's1', collector: 'ec2-compute', stageRegion: 'us-east-1', resources: many, relationships: [], replaceRelationships: true, recordChanges: false })
    expect(r.resources).toBe(1200)
    const n = await db.prepare('SELECT COUNT(*) AS n FROM cloud_resources').first<{ n: number }>()
    expect(n?.n).toBe(1200)
    const users = await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
    expect(users?.n).toBe(2)
  })

  it('keeps previous inventory when regions leave scope only for scanned regions', async () => {
    const db = await migratedDb()
    await seedConnection(db)
    await persistStage(db, {
      connectionId: 'c1',
      scanId: 's1',
      collector: 'ec2-compute',
      stageRegion: 'eu-west-1',
      resources: [res('ec2.instance', 'i-eu', {}, { region: 'eu-west-1' })],
      relationships: [],
      replaceRelationships: true,
      recordChanges: false,
    })
    await persistStage(db, {
      connectionId: 'c1',
      scanId: 's1',
      collector: 's3',
      stageRegion: 'global',
      resources: [res('s3.bucket', 'b', {}, { region: 'global' })],
      relationships: [],
      replaceRelationships: true,
      recordChanges: false,
    })
    await reconcileRemovals(db, { connectionId: 'c1', scanId: 's2', stages: [], scannedRegions: ['us-east-1'], recordChanges: true })
    const inv = await loadResources(db, 'c1', ACCOUNT)
    expect(inv.map((r) => r.nativeId)).toEqual(['b'])
  })
})
