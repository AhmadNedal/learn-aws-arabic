/** أنواع D1 المستخدمة وإنشاء الجداول عند أول طلب */

export interface D1Result<T = Record<string, unknown>> {
  results: T[]
  success: boolean
  meta: { changes?: number }
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  run(): Promise<D1Result>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>
}

import { runMigrations } from './cloud/migrations.ts'

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS user_data (user_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, kind))`,
  `CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`,
]

let ready: Promise<void> | null = null

/** Creates the base tables, then applies the versioned Cloud Intelligence migrations. Exported for tests. */
export async function applySchema(db: D1Database): Promise<void> {
  await db.batch(SCHEMA.map((q) => db.prepare(q)))
  await runMigrations(db)
}

/** ننشئ الجداول مرة واحدة لكل نسخة من الـ Worker، فلا حاجة لتشغيل أوامر يدوية بعد النشر */
export function ensureSchema(db: D1Database): Promise<void> {
  ready ??= applySchema(db).catch((err) => {
    ready = null
    throw err
  })
  return ready
}

/** حد بسيط لعدد الطلبات في نافذة زمنية ثابتة */
export async function rateLimit(db: D1Database, key: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000)
  const start = now - (now % windowSec)
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = ?2 THEN count + 1 ELSE 1 END, window_start = ?2
       RETURNING count`,
    )
    .bind(key, start)
    .first<{ count: number }>()
  return (row?.count ?? 0) <= limit
}
