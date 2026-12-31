import { createJSONStorage, type StateStorage } from 'zustand/middleware'

/**
 * طبقة التخزين المحلي. كل البيانات حالياً في localStorage.
 * لاحقاً يمكن استبدال هذا الملف بمزامنة مع خادم وقاعدة بيانات دون تغيير بقية التطبيق.
 */
const memory = new Map<string, string>()

const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    try {
      return window.localStorage.getItem(name)
    } catch {
      return memory.get(name) ?? null
    }
  },
  setItem: (name, value) => {
    try {
      window.localStorage.setItem(name, value)
    } catch {
      memory.set(name, value)
    }
  },
  removeItem: (name) => {
    try {
      window.localStorage.removeItem(name)
    } catch {
      memory.delete(name)
    }
  },
}

export const persistStorage = createJSONStorage(() => safeLocalStorage)

export const STORAGE_KEYS = {
  user: 'sahaba:user',
  learning: 'sahaba:learning',
  architecture: 'sahaba:architecture',
  labs: 'sahaba:labs',
} as const

/** تصدير كل البيانات كملف JSON واحد */
export function exportAllData(): string {
  const out: Record<string, unknown> = { app: 'sahaba', version: 1, exportedAt: new Date().toISOString() }
  for (const key of Object.values(STORAGE_KEYS)) {
    const raw = safeLocalStorage.getItem(key) as string | null
    out[key] = raw ? JSON.parse(raw) : null
  }
  return JSON.stringify(out, null, 2)
}

export function importAllData(json: string): boolean {
  try {
    const data = JSON.parse(json)
    if (!data || data.app !== 'sahaba') return false
    for (const key of Object.values(STORAGE_KEYS)) {
      if (data[key]) safeLocalStorage.setItem(key, JSON.stringify(data[key]))
    }
    return true
  } catch {
    return false
  }
}

/** Keys of older versions that may still hold data (the first lab version kept one key per lab) */
const LEGACY_KEYS = ['sahaba:docker-lab', 'sahaba:k8s-lab']

export function clearAllData() {
  for (const key of [...Object.values(STORAGE_KEYS), ...LEGACY_KEYS]) safeLocalStorage.removeItem(key)
}
