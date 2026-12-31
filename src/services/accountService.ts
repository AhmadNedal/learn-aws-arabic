/** طلبات الحسابات والمزامنة إلى الخادم */

export interface AccountUser {
  id: string
  email: string
  name: string
  createdAt: number
}

export type SyncKind = 'profile' | 'learning' | 'architectures' | 'labs'
export interface SyncDoc {
  data: Record<string, unknown>
  updatedAt: number
}

export class ApiError extends Error {
  status: number
  code: string
  body: Record<string, unknown>
  constructor(status: number, code: string, body: Record<string, unknown>) {
    super(code)
    this.status = status
    this.code = code
    this.body = body
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
  })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    /* رد غير JSON (مثلاً صفحة HTML من خادم لا يدعم الحسابات) */
    throw new ApiError(res.status, 'not_json', {})
  }
  if (!res.ok) throw new ApiError(res.status, String(body.error ?? 'error'), body)
  return body as T
}

export const accountApi = {
  /** هل الحسابات مفعّلة على هذا الخادم؟ ومن المستخدم الحالي؟ */
  me: () => call<{ enabled: boolean; user: AccountUser | null }>('/api/me'),
  register: (email: string, password: string, name: string) => call<{ user: AccountUser }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password, name }) }),
  login: (email: string, password: string) => call<{ user: AccountUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => call<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  changePassword: (current: string, next: string) => call<{ ok: boolean }>('/api/auth/password', { method: 'POST', body: JSON.stringify({ current, next }) }),
  rename: (name: string) => call<{ user: AccountUser }>('/api/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteAccount: () => call<{ ok: boolean }>('/api/me', { method: 'DELETE' }),
  pull: () => call<{ docs: Partial<Record<SyncKind, SyncDoc>> }>('/api/sync'),
  push: (kind: SyncKind, data: Record<string, unknown>, base: number | null) => call<{ updatedAt: number }>(`/api/sync/${kind}`, { method: 'PUT', body: JSON.stringify({ data, base }) }),
}
