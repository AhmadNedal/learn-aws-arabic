/**
 * Step instrumentation: counts D1 statements and the largest bound parameter of a step, so every scan step records
 * its duration, AWS request count, D1 query count and payload sizes (cloud_step_metrics) in production as well as in tests.
 */
import type { D1Database, D1PreparedStatement } from '../db.ts'

export interface DbCounters {
  queries: number
  maxParamBytes: number
  /** D1 meta.rows_read / rows_written, summed; null when the platform does not report them (the test adapter). */
  rowsRead: number | null
  rowsWritten: number | null
  /** Largest number of rows any single statement returned; bounded reads keep this at the page size. */
  maxRowsReturned: number
}

type Meta = { meta?: { rows_read?: number; rows_written?: number }; results?: unknown[] }

function account(counters: DbCounters, r: Meta | null | undefined) {
  if (!r) return
  if (typeof r.meta?.rows_read === 'number') counters.rowsRead = (counters.rowsRead ?? 0) + r.meta.rows_read
  if (typeof r.meta?.rows_written === 'number') counters.rowsWritten = (counters.rowsWritten ?? 0) + r.meta.rows_written
  if (Array.isArray(r.results)) counters.maxRowsReturned = Math.max(counters.maxRowsReturned, r.results.length)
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
    async run() {
      counters.queries++
      const r = await stmt.run()
      account(counters, r as Meta)
      return r
    },
    async all<T>() {
      counters.queries++
      const r = await stmt.all<T>()
      account(counters, r as Meta)
      return r
    },
  })
  const unwrap = (s: D1PreparedStatement) => (s as D1PreparedStatement & { __inner?: D1PreparedStatement }).__inner ?? (s as D1PreparedStatement & { __raw?: D1PreparedStatement }).__raw ?? s
  return {
    prepare(query: string) {
      const raw = db.prepare(query)
      return Object.assign(wrap(raw), { __raw: raw })
    },
    async batch(statements: D1PreparedStatement[]) {
      counters.queries += statements.length
      const out = await db.batch(statements.map(unwrap))
      for (const r of out as Meta[]) account(counters, r)
      return out
    },
  }
}
