/**
 * المزامنة بين المتصفح والخادم.
 * البيانات تبقى محفوظة محلياً دائماً (تعمل بدون إنترنت)، وعند تسجيل الدخول تُرفع نسخة منها
 * إلى الحساب وتُدمج مع ما على الأجهزة الأخرى.
 */
import { create } from 'zustand'
import type { ArchVersion, SavedArchitecture } from '@/types'
import { useUserStore } from '@/store/userStore'
import { useLearningStore, type ChallengeResult, type DailyAnswer, type ExamAttempt } from '@/store/learningStore'
import { trimVersions, useArchitectureStore } from '@/store/architectureStore'
import { mergeLabSessions, useLabStore, type LabId, type LabSession } from '@/store/labStore'
import { accountApi, ApiError, type AccountUser, type SyncDoc, type SyncKind } from './accountService'
import { clearAllData } from './storageService'

const KINDS: SyncKind[] = ['profile', 'learning', 'architectures', 'labs']
const META_KEY = 'sahaba:sync'

export type AuthStatus = 'checking' | 'disabled' | 'guest' | 'user'
export type SyncState = 'idle' | 'syncing' | 'error' | 'offline'

interface AuthState {
  status: AuthStatus
  user: AccountUser | null
  sync: SyncState
  syncError: string | null
  lastSyncedAt: number | null
}

export const useAuthStore = create<AuthState>(() => ({ status: 'checking', user: null, sync: 'idle', syncError: null, lastSyncedAt: null }))

/* -------------------------------------------------------- بيانات المزامنة المحلية */

interface Meta {
  /** الحساب المرتبط حالياً بهذا المتصفح */
  userId: string | null
  /** آخر حساب سجّل الدخول هنا (حتى لا تُدمج بياناته في حساب آخر) */
  lastUserId: string | null
  user: AccountUser | null
  versions: Partial<Record<SyncKind, number>>
}

function readMeta(): Meta {
  try {
    const m = JSON.parse(window.localStorage.getItem(META_KEY) ?? 'null')
    if (m && typeof m === 'object') return { userId: null, lastUserId: null, user: null, versions: {}, ...m }
  } catch {
    /* تالف أو غير متاح */
  }
  return { userId: null, lastUserId: null, user: null, versions: {} }
}

function writeMeta(m: Meta) {
  try {
    window.localStorage.setItem(META_KEY, JSON.stringify(m))
  } catch {
    /* التخزين غير متاح */
  }
}

/* ------------------------------------------------------------ قراءة وتطبيق البيانات */

type Doc = Record<string, unknown>

const PROFILE_KEYS = ['onboarded', 'name', 'level', 'goals', 'services', 'allServices', 'startMode', 'aiMode', 'createdAt'] as const
const LEARNING_KEYS = ['completedLessons', 'learnedServices', 'viewedServices', 'challengeResults', 'activity', 'lastLesson', 'examAttempts', 'examMistakes', 'activeDays', 'badges', 'daily', 'labMissions'] as const

function localDoc(kind: SyncKind): Doc {
  if (kind === 'profile') {
    const s = useUserStore.getState()
    return Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]]))
  }
  if (kind === 'learning') {
    const s = useLearningStore.getState()
    return Object.fromEntries(LEARNING_KEYS.map((k) => [k, s[k]]))
  }
  if (kind === 'labs') return { sessions: useLabStore.getState().sessions }
  const s = useArchitectureStore.getState()
  return { saved: fitVersions(s.saved), deleted: s.deleted }
}

/** حد الخادم للمستند الواحد: إذا كبرت النسخ كثيراً نرسل الأحدث منها فقط */
const SYNC_BUDGET = 800_000
function fitVersions(saved: Record<string, SavedArchitecture>): Record<string, SavedArchitecture> {
  if (JSON.stringify(saved).length <= SYNC_BUDGET) return saved
  const out = structuredClone(saved)
  const all = Object.values(out).flatMap((a) => (a.versions ?? []).map((v) => ({ a, v })))
  all.sort((p, q) => p.v.at - q.v.at)
  for (const { a, v } of all) {
    a.versions = (a.versions ?? []).filter((x) => x.id !== v.id)
    if (JSON.stringify(out).length <= SYNC_BUDGET) break
  }
  return out
}

let applying = false

function applyDoc(kind: SyncKind, data: Doc) {
  applying = true
  try {
    if (kind === 'profile') {
      const patch = Object.fromEntries(PROFILE_KEYS.filter((k) => k in data).map((k) => [k, data[k]]))
      useUserStore.setState(patch)
    } else if (kind === 'learning') {
      const patch = Object.fromEntries(LEARNING_KEYS.filter((k) => k in data).map((k) => [k, data[k]]))
      useLearningStore.setState(patch)
    } else if (kind === 'labs') {
      useLabStore.setState({ sessions: (data.sessions ?? {}) as Partial<Record<LabId, LabSession>> })
    } else {
      const saved = (data.saved ?? {}) as Record<string, SavedArchitecture>
      const deleted = (data.deleted ?? {}) as Record<string, number>
      const st = useArchitectureStore.getState()
      // التصميم المفتوح حُذف من جهاز آخر: نبقيه على المساحة كمسودة غير محفوظة
      const lost = st.currentId && !saved[st.currentId]
      useArchitectureStore.setState({ saved, deleted, ...(lost ? { currentId: null, dirty: st.nodes.length > 0 } : {}) })
    }
  } finally {
    applying = false
  }
}

function emptyDoc(kind: SyncKind, user: AccountUser): Doc {
  if (kind === 'profile') return { onboarded: false, name: user.name, level: 'beginner', goals: [], services: [], allServices: false, startMode: 'template', aiMode: 'auto', createdAt: Date.now() }
  if (kind === 'learning')
    return {
      completedLessons: {},
      learnedServices: {},
      viewedServices: {},
      challengeResults: {},
      activity: [],
      lastLesson: null,
      examAttempts: [],
      examMistakes: {},
      activeDays: {},
      badges: {},
      daily: {},
      labMissions: {},
    }
  if (kind === 'labs') return { sessions: {} }
  return { saved: {}, deleted: {} }
}

/* ------------------------------------------------------------------- الدمج */

const minTs = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? Math.min(out[k], v) : v
  return out
}
const maxTs = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v)
  return out
}

// آخر تغيير يفوز، سواء كان خطأً (موجب) أو تصحيحاً (سالب)
const latestSigned = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) if (!(k in out) || Math.abs(v) > Math.abs(out[k])) out[k] = v
  return out
}

function mergeAttempts(a: ExamAttempt[] = [], b: ExamAttempt[] = []): ExamAttempt[] {
  const byId = new Map<string, ExamAttempt>()
  for (const x of [...a, ...b]) byId.set(x.id, x)
  return [...byId.values()].sort((x, y) => x.finishedAt - y.finishedAt).slice(-30)
}

function mergeLearning(a: Doc, b: Doc): Doc {
  const ca = (a.challengeResults ?? {}) as Record<string, ChallengeResult>
  const cb = (b.challengeResults ?? {}) as Record<string, ChallengeResult>
  const challengeResults: Record<string, ChallengeResult> = { ...ca }
  for (const [id, r] of Object.entries(cb)) {
    const p = challengeResults[id]
    challengeResults[id] = p ? { best: Math.max(p.best, r.best), last: p.at >= r.at ? p.last : r.last, passed: p.passed || r.passed, attempts: Math.max(p.attempts, r.attempts), at: Math.max(p.at, r.at) } : r
  }
  type Act = { date: string; type: string; at: number }
  const seen = new Set<string>()
  const activity = [...((a.activity ?? []) as Act[]), ...((b.activity ?? []) as Act[])]
    .filter((x) => {
      const k = `${x.at}:${x.type}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((x, y) => x.at - y.at)
    .slice(-600)
  type Last = { at: number } | null
  const la = a.lastLesson as Last
  const lb = b.lastLesson as Last
  return {
    completedLessons: minTs(a.completedLessons as Record<string, number>, b.completedLessons as Record<string, number>),
    learnedServices: minTs(a.learnedServices as Record<string, number>, b.learnedServices as Record<string, number>),
    viewedServices: maxTs(a.viewedServices as Record<string, number>, b.viewedServices as Record<string, number>),
    challengeResults,
    activity,
    lastLesson: !la ? lb : !lb ? la : la.at >= lb.at ? la : lb,
    examAttempts: mergeAttempts(a.examAttempts as ExamAttempt[] | undefined, b.examAttempts as ExamAttempt[] | undefined),
    examMistakes: latestSigned(a.examMistakes as Record<string, number>, b.examMistakes as Record<string, number>),
    // عدد أنشطة اليوم: نأخذ الأكبر من الجهازين، والشارة تحتفظ بأقدم وقت فتح
    activeDays: maxTs(a.activeDays as Record<string, number>, b.activeDays as Record<string, number>),
    badges: minTs(a.badges as Record<string, number>, b.badges as Record<string, number>),
    // تحدّي اليوم: أول إجابة لكل يوم هي اللي بتنحسب
    daily: firstDaily(a.daily as Record<string, DailyAnswer> | undefined, b.daily as Record<string, DailyAnswer> | undefined),
    labMissions: minTs(a.labMissions as Record<string, number>, b.labMissions as Record<string, number>),
  }
}

function firstDaily(a: Record<string, DailyAnswer> = {}, b: Record<string, DailyAnswer> = {}): Record<string, DailyAnswer> {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) if (!out[k] || v.at < out[k].at) out[k] = v
  return out
}

/** نسخ التصميم من الجهازين معاً، مع احترام النسخ المحذوفة */
function mergeVersions(x: SavedArchitecture, y: SavedArchitecture): Pick<SavedArchitecture, 'versions' | 'removedVersions'> {
  const removedVersions = maxTs(x.removedVersions, y.removedVersions)
  const all = new Map<string, ArchVersion>()
  for (const v of [...(x.versions ?? []), ...(y.versions ?? [])]) if (!removedVersions[v.id]) all.set(v.id, v)
  const versions = trimVersions([...all.values()])
  return { ...(versions.length ? { versions } : {}), ...(Object.keys(removedVersions).length ? { removedVersions } : {}) }
}

function mergeArchitectures(a: Doc, b: Doc): Doc {
  const deleted = maxTs(a.deleted as Record<string, number>, b.deleted as Record<string, number>)
  const sa = (a.saved ?? {}) as Record<string, SavedArchitecture>
  const sb = (b.saved ?? {}) as Record<string, SavedArchitecture>
  const saved: Record<string, SavedArchitecture> = {}
  for (const id of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
    const x = sa[id]
    const y = sb[id]
    const pick = !x ? y : !y ? x : x.updatedAt >= y.updatedAt ? x : y
    // الحذف أحدث من آخر تعديل: يبقى محذوفاً
    if (deleted[id] && deleted[id] >= pick.updatedAt) continue
    saved[id] = x && y ? { ...pick, ...mergeVersions(x, y) } : pick
  }
  return { saved, deleted }
}

function merge(kind: SyncKind, local: Doc, server: Doc, guestJoin: boolean): Doc {
  if (kind === 'learning') return mergeLearning(local, server)
  if (kind === 'architectures') return mergeArchitectures(local, server)
  if (kind === 'labs') return { sessions: mergeLabSessions(local.sessions as Partial<Record<LabId, LabSession>>, server.sessions as Partial<Record<LabId, LabSession>>) }
  // الملف الشخصي: نسخة الحساب أولى، إلا إذا كان الحساب جديداً ولم يُكمل خطوات البداية
  if (guestJoin && !server.onboarded && local.onboarded) return local
  return server
}

/* ------------------------------------------------------------------ الرفع */

const lastPushed: Partial<Record<SyncKind, string>> = {}
const timers: Partial<Record<SyncKind, number>> = {}
const unsubs: (() => void)[] = []
let meta = readMeta()

function setSync(sync: SyncState, syncError: string | null = null) {
  useAuthStore.setState({ sync, syncError, ...(sync === 'idle' ? { lastSyncedAt: Date.now() } : {}) })
}

async function push(kind: SyncKind, attempt = 0): Promise<void> {
  if (!meta.userId) return
  const data = localDoc(kind)
  const text = JSON.stringify(data)
  if (lastPushed[kind] === text) return
  if (!navigator.onLine) return setSync('offline')
  setSync('syncing')
  try {
    const { updatedAt } = await accountApi.push(kind, data, meta.versions[kind] ?? null)
    meta = { ...meta, versions: { ...meta.versions, [kind]: updatedAt } }
    writeMeta(meta)
    lastPushed[kind] = text
    setSync('idle')
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && attempt < 3) {
      // جهاز آخر سبقنا: ندمج نسخته مع نسختنا ثم نعيد الرفع
      const doc = err.body.doc as SyncDoc
      applyDoc(kind, merge(kind, localDoc(kind), doc.data, false))
      meta = { ...meta, versions: { ...meta.versions, [kind]: doc.updatedAt } }
      return push(kind, attempt + 1)
    }
    if (err instanceof ApiError && err.status === 401) return handleSignedOut()
    setSync(navigator.onLine ? 'error' : 'offline', err instanceof ApiError ? err.code : 'network')
  }
}

function schedule(kind: SyncKind) {
  if (applying || !meta.userId) return
  window.clearTimeout(timers[kind])
  // lab sessions change with every command: wait for a pause, so typing does not use up the sync rate limit
  timers[kind] = window.setTimeout(() => push(kind), kind === 'labs' ? 8000 : 1500)
}

function watchStores() {
  stopWatching()
  unsubs.push(
    useUserStore.subscribe((s, p) => PROFILE_KEYS.some((k) => s[k] !== p[k]) && schedule('profile')),
    useLearningStore.subscribe((s, p) => LEARNING_KEYS.some((k) => s[k] !== p[k]) && schedule('learning')),
    useArchitectureStore.subscribe((s, p) => (s.saved !== p.saved || s.deleted !== p.deleted) && schedule('architectures')),
    useLabStore.subscribe((s, p) => s.sessions !== p.sessions && schedule('labs')),
  )
}

function stopWatching() {
  while (unsubs.length) unsubs.pop()!()
  for (const k of KINDS) window.clearTimeout(timers[k])
}

/* ------------------------------------------------------------------- السحب */

/** يسحب نسخة الحساب ويدمجها مع البيانات المحلية ثم يرفع النتيجة */
export async function syncNow(): Promise<void> {
  const user = useAuthStore.getState().user
  if (!user) return
  if (!navigator.onLine) return setSync('offline')
  setSync('syncing')
  try {
    const { docs } = await accountApi.pull()
    const previous = meta.userId ?? meta.lastUserId
    const otherAccount = Boolean(previous && previous !== user.id)
    const guestJoin = !previous
    for (const kind of KINDS) {
      const server = docs[kind]
      if (!server) {
        // حساب جديد على جهاز استخدمه حساب آخر: نبدأ من الصفر ولا ننقل بيانات الحساب السابق
        if (otherAccount) applyDoc(kind, emptyDoc(kind, user))
        continue // تُرفع البيانات المحلية بالأسفل
      }
      if (otherAccount) {
        // حساب مختلف عن آخر حساب على هذا الجهاز: نعرض بياناته فقط ولا ندمج بيانات غيره
        applyDoc(kind, server.data)
      } else if (guestJoin || server.updatedAt !== meta.versions[kind]) {
        applyDoc(kind, merge(kind, localDoc(kind), server.data, guestJoin))
      }
      meta = { ...meta, versions: { ...meta.versions, [kind]: server.updatedAt } }
      lastPushed[kind] = JSON.stringify(server.data)
    }
    meta = { ...meta, userId: user.id, lastUserId: user.id, user }
    writeMeta(meta)
    for (const kind of KINDS) await push(kind)
    if (useAuthStore.getState().sync === 'syncing') setSync('idle')
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return handleSignedOut()
    setSync(navigator.onLine ? 'error' : 'offline', err instanceof ApiError ? err.code : 'network')
  }
}

function handleSignedOut() {
  stopWatching()
  meta = { ...meta, userId: null, user: null, versions: {} }
  writeMeta(meta)
  useAuthStore.setState({ status: 'guest', user: null, sync: 'idle' })
}

async function signedIn(user: AccountUser) {
  useAuthStore.setState({ status: 'user', user })
  await syncNow()
  watchStores()
}

/* ------------------------------------------------------------------ الواجهة */

let started = false

/** يُستدعى مرة عند فتح المنصة */
export async function initAccount() {
  if (started) return
  started = true
  window.addEventListener('online', () => useAuthStore.getState().user && syncNow())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && useAuthStore.getState().user && syncNow())
  window.setInterval(() => useAuthStore.getState().user && document.visibilityState === 'visible' && syncNow(), 5 * 60 * 1000)
  try {
    const { enabled, user } = await accountApi.me()
    if (!enabled) return useAuthStore.setState({ status: 'disabled' })
    if (user) await signedIn(user)
    else {
      if (meta.userId) handleSignedOut()
      useAuthStore.setState({ status: 'guest' })
    }
  } catch {
    // بدون إنترنت: نبقى على آخر حساب معروف ونزامن عند عودة الاتصال
    if (!navigator.onLine && meta.userId && meta.user) {
      useAuthStore.setState({ status: 'user', user: meta.user, sync: 'offline' })
      watchStores()
    } else useAuthStore.setState({ status: 'disabled' })
  }
}

export async function register(email: string, password: string, name: string) {
  const { user } = await accountApi.register(email, password, name)
  await signedIn(user)
  return user
}

export async function login(email: string, password: string) {
  const { user } = await accountApi.login(email, password)
  await signedIn(user)
  return user
}

/** تسجيل الخروج، مع خيار حذف البيانات من هذا الجهاز (للأجهزة المشتركة) */
export async function logout(clearLocal: boolean) {
  // نرفع آخر التعديلات قبل الخروج
  for (const k of KINDS) {
    window.clearTimeout(timers[k])
    await push(k).catch(() => {})
  }
  await accountApi.logout().catch(() => {})
  handleSignedOut()
  if (clearLocal) {
    clearAllData()
    meta = { userId: null, lastUserId: null, user: null, versions: {} }
    writeMeta(meta)
    window.location.assign('/welcome')
  }
}

export async function deleteAccount() {
  await accountApi.deleteAccount()
  stopWatching()
  // البيانات المحلية تبقى على هذا الجهاز كضيف
  meta = { userId: null, lastUserId: null, user: null, versions: {} }
  writeMeta(meta)
  useAuthStore.setState({ status: 'guest', user: null, sync: 'idle' })
}

export function setAccountUser(user: AccountUser) {
  meta = { ...meta, user }
  writeMeta(meta)
  useAuthStore.setState({ user })
}
