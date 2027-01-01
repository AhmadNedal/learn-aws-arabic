/**
 * Lab sessions: the simulator state and the terminal history of each terminal lab. They are kept in this browser and,
 * for signed-in users, synced to the account (sync kind "labs"), so a lab continues on another device.
 * Which missions were completed is kept in the learning store (labMissions), where the badges read it.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { persistStorage, STORAGE_KEYS } from '@/services/storageService'

export type LabId = 'docker' | 'k8s'

export interface LabLine {
  /** suggest: a command the learner probably meant, shown as a button */
  kind: 'in' | 'out' | 'err' | 'note' | 'info' | 'suggest'
  text: string
}

/** state null marks a lab that was reset, so the reset also reaches other devices */
export interface LabSession {
  state: unknown
  lines: LabLine[]
  at: number
}

interface LabStoreState {
  sessions: Partial<Record<LabId, LabSession>>
  saveSession: (lab: LabId, state: unknown, lines: LabLine[], at: number) => void
}

/** Limits that keep one synced document small */
export const MAX_LINES = 200
const MAX_EVENTS = 800

const LEGACY_KEYS: Record<LabId, string> = { docker: 'sahaba:docker-lab', k8s: 'sahaba:k8s-lab' }

/** Sessions saved by the first version of the labs, one localStorage key per lab */
function legacySessions(): Partial<Record<LabId, LabSession>> {
  const out: Partial<Record<LabId, LabSession>> = {}
  if (typeof window === 'undefined') return out
  for (const [lab, key] of Object.entries(LEGACY_KEYS) as [LabId, string][]) {
    try {
      const v = JSON.parse(window.localStorage.getItem(key) ?? 'null')
      if (v?.state?.events && Array.isArray(v.lines)) out[lab] = { state: v.state, lines: v.lines.slice(-MAX_LINES), at: 1 }
    } catch {
      // unreadable or blocked storage: start fresh
    }
  }
  return out
}

/** Trims what grows without limit: terminal lines, and the simulator's event log */
export function compactSession(state: unknown, lines: LabLine[], at: number): LabSession {
  const s = state as { events?: string[] } | null
  const trimmed = s?.events && s.events.length > MAX_EVENTS ? { ...s, events: s.events.slice(-MAX_EVENTS) } : state
  return { state: trimmed, lines: lines.slice(-MAX_LINES), at }
}

export const useLabStore = create<LabStoreState>()(
  persist(
    (set, get) => ({
      sessions: legacySessions(),
      saveSession: (lab, state, lines, at) => set({ sessions: { ...get().sessions, [lab]: compactSession(state, lines, at) } }),
    }),
    { name: STORAGE_KEYS.labs, storage: persistStorage, version: 1 },
  ),
)

/** Two devices: per lab, the session changed last wins */
export function mergeLabSessions(a: Partial<Record<LabId, LabSession>> = {}, b: Partial<Record<LabId, LabSession>> = {}) {
  const out: Partial<Record<LabId, LabSession>> = { ...a }
  for (const [lab, s] of Object.entries(b) as [LabId, LabSession][]) if (!out[lab] || s.at > out[lab].at) out[lab] = s
  return out
}
