/** الحسابات: التسجيل وتسجيل الدخول والجلسات وكلمات المرور */
import { z } from 'zod'
import type { D1Database } from './db.ts'
import { rateLimit } from './db.ts'
import { clientIp, json } from './http.ts'

const COOKIE = 'sahaba_session'
const SESSION_DAYS = 30
const ITERATIONS = 100_000 // الحد الأقصى لـ PBKDF2 في Cloudflare Workers

export interface User {
  id: string
  email: string
  name: string
  created_at: number
}

const enc = new TextEncoder()
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes))
  return b64(a).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function sha256(text: string) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(text)))
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations }, key, 256))
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(await pbkdf2(password, salt, ITERATIONS))}`
}

function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function verifyPassword(password: string, stored: string) {
  const [alg, iter, salt, hash] = stored.split('$')
  if (alg !== 'pbkdf2' || !salt || !hash) return false
  return equal(await pbkdf2(password, unb64(salt), Number(iter)), unb64(hash))
}

/* ------------------------------------------------------------------ الجلسات */

function readCookie(request: Request): string | null {
  const m = /(?:^|;\s*)sahaba_session=([A-Za-z0-9_-]+)/.exec(request.headers.get('cookie') ?? '')
  return m ? m[1] : null
}

function cookieHeader(token: string, maxAge: number) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
}

async function createSession(db: D1Database, userId: string) {
  const token = randomToken()
  const now = Date.now()
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), userId, now + SESSION_DAYS * 864e5, now).run()
  // تنظيف الجلسات المنتهية من وقت لآخر
  if (Math.random() < 0.1) await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run()
  return cookieHeader(token, SESSION_DAYS * 86400)
}

export async function currentUser(db: D1Database, request: Request): Promise<User | null> {
  const token = readCookie(request)
  if (!token) return null
  return db
    .prepare('SELECT u.id, u.email, u.name, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .bind(await sha256(token), Date.now())
    .first<User>()
}

const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, createdAt: u.created_at })

/* ------------------------------------------------------------------ الطلبات */

const Email = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .pipe(z.email())
const Password = z.string().min(8).max(200)
const Register = z.object({ email: Email, password: Password, name: z.string().trim().max(80).default('') })
const Login = z.object({ email: Email, password: z.string().min(1).max(200) })
const ChangePassword = z.object({ current: z.string().min(1).max(200), next: Password })

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  try {
    return schema.parse(await request.json())
  } catch {
    return null
  }
}

export async function handleAuth(path: string, request: Request, db: D1Database): Promise<Response> {
  const ip = clientIp(request)

  if (path === '/api/me' && request.method === 'GET') {
    const user = await currentUser(db, request)
    return json({ enabled: true, user: user ? publicUser(user) : null })
  }

  if (path === '/api/auth/register' && request.method === 'POST') {
    if (!(await rateLimit(db, `register:${ip}`, 8, 3600))) return json({ error: 'rate_limited' }, 429)
    const data = await body(request, Register)
    if (!data) return json({ error: 'invalid_input' }, 400)
    const exists = await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(data.email).first()
    if (exists) return json({ error: 'email_taken' }, 409)
    const id = crypto.randomUUID()
    await db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, data.email, data.name, await hashPassword(data.password), Date.now()).run()
    const cookie = await createSession(db, id)
    return json({ user: { id, email: data.email, name: data.name, createdAt: Date.now() } }, 201, { 'set-cookie': cookie })
  }

  if (path === '/api/auth/login' && request.method === 'POST') {
    const data = await body(request, Login)
    if (!data) return json({ error: 'invalid_input' }, 400)
    if (!(await rateLimit(db, `login:${ip}`, 20, 900)) || !(await rateLimit(db, `login-email:${data.email}`, 10, 900))) return json({ error: 'rate_limited' }, 429)
    const row = await db.prepare('SELECT id, email, name, created_at, password_hash FROM users WHERE email = ?').bind(data.email).first<User & { password_hash: string }>()
    // نتحقق دائماً بنفس الكلفة حتى لا يُعرف وجود البريد من زمن الرد
    const ok = await verifyPassword(data.password, row?.password_hash ?? 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
    if (!row || !ok) return json({ error: 'invalid_credentials' }, 401)
    const cookie = await createSession(db, row.id)
    return json({ user: publicUser(row) }, 200, { 'set-cookie': cookie })
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    const token = readCookie(request)
    if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) })
  }

  const user = await currentUser(db, request)
  if (!user) return json({ error: 'unauthorized' }, 401)

  if (path === '/api/auth/password' && request.method === 'POST') {
    if (!(await rateLimit(db, `password:${user.id}`, 10, 900))) return json({ error: 'rate_limited' }, 429)
    const data = await body(request, ChangePassword)
    if (!data) return json({ error: 'invalid_input' }, 400)
    const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>()
    if (!row || !(await verifyPassword(data.current, row.password_hash))) return json({ error: 'invalid_credentials' }, 401)
    // تغيير كلمة المرور ينهي كل الجلسات الأخرى
    await db.batch([db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(data.next), user.id), db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id)])
    const cookie = await createSession(db, user.id)
    return json({ ok: true }, 200, { 'set-cookie': cookie })
  }

  if (path === '/api/me' && request.method === 'PATCH') {
    const data = await body(request, z.object({ name: z.string().trim().max(80) }))
    if (!data) return json({ error: 'invalid_input' }, 400)
    await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(data.name, user.id).run()
    return json({ user: publicUser({ ...user, name: data.name }) })
  }

  if (path === '/api/me' && request.method === 'DELETE') {
    // Cloud connections and all of their data are removed by ON DELETE CASCADE from users; the audit log has no foreign key and is deleted explicitly.
    await db.batch([
      db.prepare('DELETE FROM user_data WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM cloud_connections WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM cloud_audit_log WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ])
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) })
  }

  return json({ error: 'not_found' }, 404)
}
