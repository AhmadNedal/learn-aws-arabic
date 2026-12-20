import { create } from 'zustand'
import { uid } from '@/utils/id'

export type ToastKind = 'success' | 'error' | 'info'

export interface Toast {
  id: string
  kind: ToastKind
  message: string
}

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** زر ثالث اختياري */
  altLabel?: string
}

export type ConfirmResult = 'confirm' | 'alt' | 'cancel'

interface UiState {
  toasts: Toast[]
  confirm: (ConfirmOptions & { resolve: (r: ConfirmResult) => void }) | null
  paletteOpen: boolean
  sidebarCollapsed: boolean
  mobileNavOpen: boolean
  toast: (message: string, kind?: ToastKind) => void
  dismissToast: (id: string) => void
  ask: (opts: ConfirmOptions) => Promise<ConfirmResult>
  closeConfirm: (r: ConfirmResult) => void
  setPaletteOpen: (open: boolean) => void
  toggleSidebar: () => void
  setMobileNav: (open: boolean) => void
}

export const useUiStore = create<UiState>()((set, get) => ({
  toasts: [],
  confirm: null,
  paletteOpen: false,
  sidebarCollapsed: false,
  mobileNavOpen: false,
  toast: (message, kind = 'success') => {
    const id = uid('t')
    set({ toasts: [...get().toasts.slice(-3), { id, kind, message }] })
    window.setTimeout(() => get().dismissToast(id), 3800)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  ask: (opts) =>
    new Promise<ConfirmResult>((resolve) => {
      set({ confirm: { ...opts, resolve } })
    }),
  closeConfirm: (r) => {
    get().confirm?.resolve(r)
    set({ confirm: null })
  },
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
  setMobileNav: (open) => set({ mobileNavOpen: open }),
}))

export const toast = (message: string, kind?: ToastKind) => useUiStore.getState().toast(message, kind)
export const ask = (opts: ConfirmOptions) => useUiStore.getState().ask(opts)
