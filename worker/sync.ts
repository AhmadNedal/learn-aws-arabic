/** مزامنة بيانات المستخدم: الملف الشخصي والتقدم والتصاميم المحفوظة */
import { z } from 'zod'
import type { D1Database } from './db.ts'
import { rateLimit } from './db.ts'
import type { User } from './auth.ts'
import { json } from './http.ts'

const KINDS = ['profile', 'learning', 'architectures', 'labs'] as const
const MAX_DOC = 900_000 // أقل من حد الصف في D1

const Put = z.object({ data: z.record(z.string(), z.unknown()), base: z.number().int().nonnegative().nullable() })

export async function handleSync(path: string, request: Request, db: D1Database, user: User): Promise<Response> {
  if (path === '/api/sync' && request.method === 'GET') {
    const rows = await db.prepare('SELECT kind, data, updated_at FROM user_data WHERE user_id = ?').bind(user.id).all<{ kind: string; data: string; updated_at: number }>()
    const docs: Record<string, { data: unknown; updatedAt: number }> = {}
    for (const r of rows.results) docs[r.kind] = { data: JSON.parse(r.data), updatedAt: r.updated_at }
    return json({ docs })
  }

  const m = /^\/api\/sync\/(profile|learning|architectures|labs)$/.exec(path)
  if (m && request.method === 'PUT') {
    if (!(await rateLimit(db, `sync:${user.id}`, 240, 3600))) return json({ error: 'rate_limited' }, 429)
    const kind = m[1] as (typeof KINDS)[number]
    const raw = await request.text()
    if (raw.length > MAX_DOC) return json({ error: 'too_large' }, 413)
    let body: z.infer<typeof Put>
    try {
      body = Put.parse(JSON.parse(raw))
    } catch {
      return json({ error: 'invalid_input' }, 400)
    }
    const current = await db.prepare('SELECT data, updated_at FROM user_data WHERE user_id = ? AND kind = ?').bind(user.id, kind).first<{ data: string; updated_at: number }>()
    // جهاز آخر عدّل البيانات بعد آخر مزامنة لهذا الجهاز: نعيد النسخة الأحدث ليدمجها
    if (current && body.base !== current.updated_at) return json({ error: 'conflict', doc: { data: JSON.parse(current.data), updatedAt: current.updated_at } }, 409)
    const now = Math.max(Date.now(), (current?.updated_at ?? 0) + 1)
    await db
      .prepare('INSERT INTO user_data (user_id, kind, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(user.id, kind, JSON.stringify(body.data), now)
      .run()
    return json({ updatedAt: now })
  }

  return json({ error: 'not_found' }, 404)
}
