/**
 * Step instrumentation: counts D1 statements and the largest bound parameter of a step, so every scan step records
 * its duration, AWS request count, D1 query count and payload sizes (cloud_step_metrics) in production as well as in tests.
 */
import type { D1Database, D1PreparedStatement } from '../db.ts'

export interface DbCounters {
  queries: number
  maxParamBytes: number
}

function size(v: unknown): number {
  if (typeof v === 'string') return v.length
  if (v instanceof Uint8Array) return v.byteLength
  return 8
}

export function countingDb(db: D1Database, counters: DbCounters): D1Database {
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      for (const v of values) counters.maxParamBytes = Math.max(counters.maxParamBytes, size(v))
      const bound = stmt.bind(...values)
      // Keep the original statement reachable for batch(), which needs the platform's own object.
      return Object.assign(wrap(bound), { __inner: bound })
    },
    first<T>() {
      counters.queries++
      return stmt.first<T>()
    },
    run() {
      counters.queries++
      return stmt.run()
    },
    all<T>() {
      counters.queries++
      return stmt.all<T>()
    },
  })
  const unwrap = (s: D1PreparedStatement) => (s as D1PreparedStatement & { __inner?: D1PreparedStatement }).__inner ?? (s as D1PreparedStatement & { __raw?: D1PreparedStatement }).__raw ?? s
  return {
    prepare(query: string) {
      const raw = db.prepare(query)
      return Object.assign(wrap(raw), { __raw: raw })
    },
    batch(statements: D1PreparedStatement[]) {
      counters.queries += statements.length
      return db.batch(statements.map(unwrap))
    },
  }
}
