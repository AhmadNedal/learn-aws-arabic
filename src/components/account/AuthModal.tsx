import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Eye, EyeOff, Info, LogIn, UserPlus } from 'lucide-react'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { ApiError } from '@/services/accountService'
import { login, register, useAuthStore } from '@/services/syncService'
import { toast } from '@/store/uiStore'
import { t } from '@/localization'

type Tab = 'login' | 'register'

/** فتح نافذة الحساب من أي مكان في المنصة */
export const useAuthModal = create<{ open: boolean; tab: Tab; onDone?: () => void; show: (tab?: Tab, onDone?: () => void) => void; hide: () => void }>((set) => ({
  open: false,
  tab: 'login',
  show: (tab = 'login', onDone) => set({ open: true, tab, onDone }),
  hide: () => set({ open: false, onDone: undefined }),
}))

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 503 || err.code === 'not_json' || err.status === 404) return t.account.errors.disabled
    return (t.account.errors as Record<string, string>)[err.code] ?? t.account.errors.generic
  }
  return t.account.errors.network
}

export function AuthModal() {
  const { open, tab, onDone, hide, show } = useAuthModal()
  const status = useAuthStore((s) => s.status)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setError(null)
      setPassword('')
    }
  }, [open, tab])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const user = tab === 'login' ? await login(email, password) : await register(email, password, name)
      toast(tab === 'login' ? t.account.welcomeBack(user.name) : t.account.created)
      hide()
      onDone?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const disabled = status === 'disabled'

  return (
    <Modal open={open} onClose={hide} size="sm" title={tab === 'login' ? t.account.signIn : t.account.register} description={t.account.subtitle}>
      <form onSubmit={submit} className="space-y-4 p-6" data-auth-form={tab}>
        {disabled && (
          <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-tint px-3 py-2 text-[0.8rem] text-warning-fg">
            <Info className="mt-0.5 size-4 shrink-0" />
            {t.account.errors.disabled}
          </p>
        )}
        {tab === 'register' && (
          <label className="block">
            <span className="mb-1.5 block text-[0.8rem] font-medium">{t.account.name}</span>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.account.namePlaceholder} maxLength={80} autoComplete="name" name="name" />
          </label>
        )}
        <label className="block">
          <span className="mb-1.5 block text-[0.8rem] font-medium">{t.account.email}</span>
          <input className="field" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" name="email" data-autofocus />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[0.8rem] font-medium">{t.account.password}</span>
          <div className="relative">
            <input
              className="field pl-10"
              type={reveal ? 'text' : 'password'}
              dir="ltr"
              required
              minLength={tab === 'register' ? 8 : 1}
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              name="password"
            />
            <button type="button" onClick={() => setReveal(!reveal)} className="absolute inset-y-0 left-3 flex items-center text-subtle hover:text-fg" aria-label={t.account.password}>
              {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {tab === 'register' && <span className="mt-1 block text-[0.72rem] text-subtle">{t.account.passwordHint}</span>}
        </label>

        {error && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger-tint px-3 py-2 text-[0.8rem] text-danger-fg" data-auth-error>
            {error}
          </p>
        )}

        <Button type="submit" variant="primary" className="w-full" disabled={busy || disabled} icon={tab === 'login' ? <LogIn className="size-4" /> : <UserPlus className="size-4" />}>
          {tab === 'login' ? t.account.submitLogin : t.account.submitRegister}
        </Button>

        <p className="text-[0.74rem] leading-relaxed text-muted">{tab === 'register' ? `${t.account.localNote} ${t.account.noReset}` : t.account.localNote}</p>

        <button type="button" onClick={() => show(tab === 'login' ? 'register' : 'login', onDone)} className="w-full text-center text-[0.8rem] font-medium text-accent hover:underline">
          {tab === 'login' ? t.account.toRegister : t.account.toLogin}
        </button>
      </form>
    </Modal>
  )
}
