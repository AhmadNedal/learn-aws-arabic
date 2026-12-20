import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { GoalId, Level, StartMode } from '@/types'
import { persistStorage, STORAGE_KEYS } from '@/services/storageService'

export type AiMode = 'auto' | 'demo'

interface UserState {
  onboarded: boolean
  name: string
  level: Level
  goals: GoalId[]
  services: string[]
  allServices: boolean
  startMode: StartMode
  aiMode: AiMode
  createdAt: number
  completeOnboarding: (data: { name: string; level: Level; goals: GoalId[]; services: string[]; allServices: boolean; startMode: StartMode }) => void
  update: (patch: Partial<Pick<UserState, 'name' | 'level' | 'goals' | 'services' | 'allServices' | 'aiMode'>>) => void
  restartOnboarding: () => void
}

export const useUserStore = create<UserState>()(
  persist(
    (set) => ({
      onboarded: false,
      name: '',
      level: 'beginner',
      goals: [],
      services: [],
      allServices: false,
      startMode: 'template',
      aiMode: 'auto',
      createdAt: Date.now(),
      completeOnboarding: (data) => set({ ...data, onboarded: true }),
      update: (patch) => set(patch),
      restartOnboarding: () => set({ onboarded: false }),
    }),
    { name: STORAGE_KEYS.user, storage: persistStorage, version: 1 },
  ),
)
