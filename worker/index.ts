/**
 * نقطة الدخول على Cloudflare Workers.
 * - /api/analyze و /api/assistant و /api/interview: الذكاء الاصطناعي (المفتاح ANTHROPIC_API_KEY كـ Secret).
 * - /api/me و /api/auth/* و /api/sync: الحسابات والمزامنة (قاعدة بيانات D1 باسم DB).
 * - / تُقدَّم من home.html (نسخة جاهزة لمحركات البحث)، وكل ما عداه من ملفات الموقع (dist).
 */
import { analyze } from '../api/analyze.ts'
import { assistant } from '../api/assistant.ts'
import { interview } from '../api/interview.ts'
import { currentUser, handleAuth } from './auth.ts'
import { ensureSchema, rateLimit, type D1Database } from './db.ts'
import { clientIp, json, sameOrigin } from './http.ts'
import { handleSync } from './sync.ts'
import type { CloudEnv, WorkflowBinding } from './cloud/core.ts'
import { handleCloud } from './cloud/router.ts'

export { ScanWorkflow } from './cloud/workflow.ts'

interface Env extends Omit<CloudEnv, 'DB'> {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  DB?: D1Database
  ANTHROPIC_API_KEY?: string
  AI_MODEL?: string
  SCAN_WORKFLOW?: WorkflowBinding
}

interface ExecutionContext {
  waitUntil(p: Promise<unknown>): void
}

/** حدود استخدام الذكاء الاصطناعي حتى لا يُستنزف رصيد المفتاح */
const AI_LIMITS = { analyze: { user: 30, guest: 10 }, assistant: { user: 80, guest: 25 }, interview: { user: 20, guest: 6 } } as const

async function aiAllowed(env: Env, request: Request, kind: keyof typeof AI_LIMITS): Promise<boolean> {
  if (!env.DB) return true
  await ensureSchema(env.DB)
  const user = await currentUser(env.DB, request)
  const limit = user ? AI_LIMITS[kind].user : AI_LIMITS[kind].guest
  return rateLimit(env.DB, `${kind}:${user ? user.id : clientIp(request)}`, limit, 3600)
}

async function api(url: URL, request: Request, env: Env, exec: ExecutionContext | null): Promise<Response> {
  const path = url.pathname
  if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403)

  if (path === '/api/analyze' || path === '/api/assistant' || path === '/api/interview') {
    const kind = path === '/api/analyze' ? 'analyze' : path === '/api/interview' ? 'interview' : 'assistant'
    if (request.method === 'GET') return json({ configured: Boolean(env.ANTHROPIC_API_KEY) })
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    if (env.ANTHROPIC_API_KEY && !(await aiAllowed(env, request, kind))) return json({ error: 'rate_limited' }, 429)
    if (kind === 'interview') return interview(request, env.ANTHROPIC_API_KEY, env.AI_MODEL)
    return kind === 'analyze' ? analyze(request, env.ANTHROPIC_API_KEY, env.AI_MODEL) : assistant(request, env.ANTHROPIC_API_KEY, env.AI_MODEL)
  }

  if (path === '/api/me' || path.startsWith('/api/auth/') || path.startsWith('/api/sync')) {
    // بدون قاعدة بيانات تعمل المنصة كضيف فقط
    if (!env.DB) return path === '/api/me' && request.method === 'GET' ? json({ enabled: false, user: null }) : json({ error: 'accounts_disabled' }, 503)
    await ensureSchema(env.DB)
    if (path.startsWith('/api/sync')) {
      const user = await currentUser(env.DB, request)
      if (!user) return json({ error: 'unauthorized' }, 401)
      return handleSync(path, request, env.DB, user)
    }
    return handleAuth(path, request, env.DB)
  }

  if (path === '/api/cloud' || path.startsWith('/api/cloud/')) {
    if (!env.DB) return json({ error: 'accounts_disabled' }, 503)
    await ensureSchema(env.DB)
    const user = await currentUser(env.DB, request)
    if (!user) return json({ error: 'unauthorized' }, 401)
    return handleCloud(path, request, { ...env, DB: env.DB }, user, exec)
  }

  return json({ error: 'not_found' }, 404)
}

export default {
  async fetch(request: Request, env: Env, exec?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(url, request, env, exec ?? null)
      } catch (err) {
        console.error(err)
        return json({ error: 'server_error' }, 500)
      }
    }
    // الصفحة الرئيسية لها نسخة جاهزة لمحركات البحث (home.html)، و index.html يبقى غلافاً للصفحات الخاصة
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      const res = await env.ASSETS.fetch(new Request(new URL('/home', url), request))
      if (res.ok) return res
    }
    return env.ASSETS.fetch(request)
  },
}
