import { useState } from 'react'
import { Cloud, KeyRound, LogIn, LogOut, RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { Card, Spinner } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { accountApi } from '@/services/accountService'
import { deleteAccount, logout, syncNow, useAuthStore } from '@/services/syncService'
import { ask, toast } from '@/store/uiStore'
import { errorMessage, useAuthModal } from './AuthModal'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-line py-5 last:border-0 sm:flex-row sm:items-start sm:justify-between">
      <div className="max-w-md">
        <div className="text-sm font-medium">{label}</div>
        {hint && <p className="mt-1 text-[0.8rem] leading-relaxed text-muted">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

const timeFmt = new Intl.DateTimeFormat('ar', { hour: 'numeric', minute: '2-digit' })

/** بطاقة الحساب والمزامنة في صفحة الإعدادات */
export function AccountCard() {
  const { status, user, sync, syncError, lastSyncedAt } = useAuthStore()
  const show = useAuthModal((s) => s.show)
  const [pwOpen, setPwOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)

  if (status === 'checking') return null

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await accountApi.changePassword(current, next)
      toast(t.account.passwordChanged)
      setPwOpen(false)
      setCurrent('')
      setNext('')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const onLogout = async () => {
    const r = await ask({ title: t.account.logoutTitle, message: t.account.logoutText, confirmLabel: t.account.logoutKeep, altLabel: t.account.logoutClear })
    if (r === 'cancel') return
    await logout(r === 'alt')
    if (r === 'confirm') toast(t.account.loggedOut, 'info')
  }

  const onDelete = async () => {
    const r = await ask({ title: t.account.deleteTitle, message: t.account.deleteText, confirmLabel: t.account.deleteAccount, danger: true })
    if (r !== 'confirm') return
    try {
      await deleteAccount()
      toast(t.account.deleted, 'info')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <Card className="mb-6 px-6" data-account-card={status}>
      <h2 className="flex items-center gap-2 pt-5 font-semibold">
        <Cloud className="size-4.5 text-muted" />
        {t.account.card}
      </h2>

      {status !== 'user' ? (
        <Row label={t.account.card} hint={status === 'disabled' ? t.account.disabledText : t.account.guestText}>
          {status === 'guest' && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => show('register')}>
                {t.account.register}
              </Button>
              <Button variant="secondary" icon={<LogIn className="size-4" />} onClick={() => show('login')}>
                {t.account.signIn}
              </Button>
            </div>
          )}
        </Row>
      ) : (
        <>
          <Row label={t.account.signedInAs}>
            <span dir="ltr" className="text-sm font-medium" data-account-email>
              {user?.email}
            </span>
          </Row>
          <Row label={t.account.syncStatus} hint={syncError === 'too_large' ? t.account.tooLarge : t.account.syncWhat}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={cn('inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm', sync === 'idle' ? 'border-success/30 text-success' : sync === 'error' ? 'border-danger/30 text-danger' : 'border-warning/30 text-warning')} data-sync-state={sync}>
                {sync === 'syncing' ? <Spinner className="size-3.5" /> : <span className={cn('size-2 rounded-full', sync === 'idle' ? 'bg-success' : sync === 'error' ? 'bg-danger' : 'bg-warning')} />}
                {t.account.sync[sync]}
              </span>
              {lastSyncedAt && sync === 'idle' && <span className="text-[0.76rem] text-subtle">{t.account.lastSync(timeFmt.format(lastSyncedAt))}</span>}
              <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => syncNow()} disabled={sync === 'syncing'}>
                {t.account.syncNow}
              </Button>
            </div>
          </Row>
          <Row label={t.account.changePassword} hint={t.account.noReset}>
            {pwOpen ? (
              <form onSubmit={changePassword} className="flex w-full max-w-xs flex-col gap-2 sm:w-72">
                <input className="field" type="password" dir="ltr" required placeholder={t.account.currentPassword} aria-label={t.account.currentPassword} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
                <input className="field" type="password" dir="ltr" required minLength={8} placeholder={t.account.newPassword} aria-label={t.account.newPassword} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
                <div className="flex gap-2">
                  <Button type="submit" size="sm" variant="primary" disabled={busy}>
                    {t.account.savePassword}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPwOpen(false)}>
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            ) : (
              <Button variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setPwOpen(true)}>
                {t.account.changePassword}
              </Button>
            )}
          </Row>
          <Row label={t.account.logout}>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={onLogout} data-logout>
                {t.account.logout}
              </Button>
              <Button variant="ghost" className="text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={onDelete}>
                {t.account.deleteAccount}
              </Button>
            </div>
          </Row>
        </>
      )}
    </Card>
  )
}
