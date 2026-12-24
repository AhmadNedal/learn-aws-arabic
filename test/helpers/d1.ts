/**
 * In-memory D1 adapter backed by node:sqlite, used by integration tests.
 * Mirrors the subset of the D1 API used by the Worker, with foreign keys enforced like production D1.
 */
import { DatabaseSync } from 'node:sqlite'
import type { D1Database, D1PreparedStatement, D1Result } from '../../worker/db.ts'

type Value = string | number | bigint | null | Uint8Array

function normalize(values: unknown[]): Value[] {
  return values.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Value)))
}

class Statement implements D1PreparedStatement {
  private db: DatabaseSync
  private sql: string
  values: Value[] = []
  constructor(db: DatabaseSync, sql: string) {
    this.db = db
    this.sql = sql
  }
  bind(...values: unknown[]): D1PreparedStatement {
    const s = new Statement(this.db, this.sql)
    s.values = normalize(values)
    return s
  }
  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null
  }
  async run(): Promise<D1Result> {
    return this.runSync()
  }
  runSync(): D1Result {
    const r = this.db.prepare(this.sql).run(...this.values)
    return { results: [], success: true, meta: { changes: Number(r.changes) } }
  }
  async all<T>(): Promise<D1Result<T>> {
    return { results: this.db.prepare(this.sql).all(...this.values) as T[], success: true, meta: {} }
  }
  isRead() {
    return /^\s*(SELECT|WITH)/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)
  }
  allSync(): D1Result {
    return { results: this.db.prepare(this.sql).all(...this.values) as Record<string, unknown>[], success: true, meta: {} }
  }
}

export interface TestD1 extends D1Database {
  raw: DatabaseSync
}

export function createTestD1(): TestD1 {
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  return {
    raw,
    prepare: (sql: string) => new Statement(raw, sql),
    async batch(statements: D1PreparedStatement[]) {
      raw.exec('BEGIN')
      try {
        const out = (statements as Statement[]).map((s) => (s.isRead() ? s.allSync() : s.runSync()))
        raw.exec('COMMIT')
        return out
      } catch (err) {
        raw.exec('ROLLBACK')
        throw err
      }
    },
  }
}
