/**
 * Beta feedback: signed-in users send short reports from any Cloud Intelligence page; the operator reads them on the
 * metrics page. The sender's e-mail is shown to the operator only when the sender allowed contact.
 */
import type { FeedbackCategory, FeedbackInput } from '../../src/cloud/model.ts'
import type { D1Database } from '../db.ts'
import type { z } from 'zod'
import { audit, newId } from './core.ts'
import { getConnection } from './connections.ts'

// Control and bidi-override characters have no place in a feedback message and would confuse the operator view.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g

export async function submitFeedback(db: D1Database, userId: string, input: z.infer<typeof FeedbackInput>) {
  // A connection id is kept only if it belongs to the sender; any other id is an error, not silently dropped.
  if (input.connectionId) await getConnection(db, userId, input.connectionId)
  const id = newId()
  await db
    .prepare('INSERT INTO cloud_feedback (id, user_id, connection_id, category, rating, message, page, contact_ok, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, userId, input.connectionId ?? null, input.category, input.rating ?? null, input.message.replace(CONTROL, ''), input.page ?? null, input.contactOk ? 1 : 0, Date.now())
    .run()
  await audit(db, userId, 'feedback_submitted', 'success', input.connectionId ?? null, input.category)
  return id
}

export interface FeedbackView {
  id: string
  category: FeedbackCategory
  rating: number | null
  message: string
  page: string | null
  /** Present only when the sender allowed contact. */
  email: string | null
  createdAt: number
}

export async function listFeedback(db: D1Database, limit = 100): Promise<{ items: FeedbackView[]; counts: Record<string, number>; averageRating: number | null }> {
  const [rows, counts, avg] = await db.batch([
    db
      .prepare('SELECT f.id, f.category, f.rating, f.message, f.page, f.contact_ok, f.created_at, u.email FROM cloud_feedback f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT ?')
      .bind(limit),
    db.prepare('SELECT category, COUNT(*) AS n FROM cloud_feedback GROUP BY category'),
    db.prepare('SELECT AVG(rating) AS r FROM cloud_feedback WHERE rating IS NOT NULL'),
  ])
  const items = (rows.results as { id: string; category: FeedbackCategory; rating: number | null; message: string; page: string | null; contact_ok: number; created_at: number; email: string }[]).map((r) => ({
    id: r.id,
    category: r.category,
    rating: r.rating,
    message: r.message,
    page: r.page,
    email: r.contact_ok ? r.email : null,
    createdAt: r.created_at,
  }))
  const r = (avg.results[0] as { r: number | null } | undefined)?.r ?? null
  return { items, counts: Object.fromEntries((counts.results as { category: string; n: number }[]).map((c) => [c.category, c.n])), averageRating: r === null ? null : Math.round(r * 10) / 10 }
}
