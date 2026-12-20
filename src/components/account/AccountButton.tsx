import { Cloud, CloudOff, LogIn, RefreshCw } from 'lucide-react'
import { useAuthStore } from '@/services/syncService'
import { useAuthModal } from './AuthModal'
import { Tooltip } from '@/components/common/Tooltip'
import { Link } from 'react-router'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

/** حالة الحساب في القائمة الجانبية: زر دخول للضيف، أو الحساب وحالة المزامنة */
export function AccountButton({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const status = useAuthStore((s) => s.status)
  const user = useAuthStore((s) => s.user)
  const sync = useAuthStore((s) => s.sync)
  const show = useAuthModal((s) => s.show)
  if (status === 'checking' || status === 'disabled') return null

  if (status === 'guest') {
    const btn = (
      <button
        type="button"
        onClick={() => show('login')}
        className={cn('flex h-10 w-full items-center gap-3 rounded-xl border border-dashed border-line-strong px-3 text-[0.86rem] text-muted transition-colors hover:border-accent/50 hover:text-fg', collapsed && 'justify-center px-0')}
        data-sign-in
      >
        <LogIn className="size-4.5 shrink-0" />
        {!collapsed && <span className="truncate">{t.account.signIn}</span>}
      </button>
    )
    return collapsed ? (
      <Tooltip label={t.account.signIn} side="end">
        {btn}
      </Tooltip>
    ) : (
      btn
    )
  }

  const Icon = sync === 'syncing' ? RefreshCw : sync === 'error' || sync === 'offline' ? CloudOff : Cloud
  const label = `${user?.email ?? ''} · ${t.account.sync[sync]}`
  const body = (
    <Link to="/settings" onClick={onNavigate} title={label} aria-label={label} className={cn('flex h-10 min-w-0 items-center gap-2.5 rounded-xl px-3 text-[0.8rem] text-muted transition-colors hover:bg-tint/[0.05] hover:text-fg', collapsed && 'justify-center px-0')} data-account={sync}>
      <Icon className={cn('size-4.5 shrink-0', sync === 'syncing' && 'animate-spin', sync === 'idle' && 'text-success', sync === 'error' && 'text-danger', sync === 'offline' && 'text-warning')} />
      {!collapsed && (
        <span className="min-w-0 flex-1 truncate" dir="ltr">
          {user?.email}
        </span>
      )}
    </Link>
  )
  return body
}
