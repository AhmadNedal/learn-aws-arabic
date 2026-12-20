/** حالة التطبيق القابل للتثبيت (PWA): التحديثات، والتثبيت، والاتصال بالإنترنت */
import { create } from 'zustand'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface PwaState {
  online: boolean
  updateReady: boolean
  installEvent: InstallPromptEvent | null
  installed: boolean
  registration: ServiceWorkerRegistration | null
}

export const usePwaStore = create<PwaState>(() => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  updateReady: false,
  installEvent: null,
  installed: typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true),
  registration: null,
}))

let userRequestedUpdate = false

/** يطبّق النسخة الجديدة ويعيد تحميل الصفحة */
export function applyUpdate() {
  const waiting = usePwaStore.getState().registration?.waiting
  if (!waiting) return window.location.reload()
  userRequestedUpdate = true
  waiting.postMessage('SKIP_WAITING')
}

export async function promptInstall(): Promise<boolean> {
  const ev = usePwaStore.getState().installEvent
  if (!ev) return false
  await ev.prompt()
  const { outcome } = await ev.userChoice
  usePwaStore.setState({ installEvent: null, installed: outcome === 'accepted' })
  return outcome === 'accepted'
}

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function initPwa() {
  window.addEventListener('online', () => usePwaStore.setState({ online: true }))
  window.addEventListener('offline', () => usePwaStore.setState({ online: false }))
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    usePwaStore.setState({ installEvent: e as InstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => usePwaStore.setState({ installed: true, installEvent: null }))

  // عامل الخدمة في نسخة الإنتاج فقط، حتى لا يخزّن ملفات التطوير
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (userRequestedUpdate) window.location.reload()
  })
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js')
      usePwaStore.setState({ registration: reg })
      const markReady = () => usePwaStore.setState({ updateReady: true })
      if (reg.waiting && navigator.serviceWorker.controller) markReady()
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing
        sw?.addEventListener('statechange', () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) markReady()
        })
      })
      // نتحقق من وجود نسخة جديدة كل ساعة وعند العودة إلى الصفحة
      window.setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000)
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reg.update().catch(() => {}))
    } catch {
      /* المتصفح لا يدعم عامل الخدمة أو رفض تسجيله */
    }
  })
}
