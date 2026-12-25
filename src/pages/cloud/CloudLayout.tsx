import { useEffect } from 'react'
import { Link, Outlet } from 'react-router'
import { CloudCog, FlaskConical, LogIn, ServerOff } from 'lucide-react'
import { FeedbackButton } from '@/components/cloud/FeedbackButton'
import { Button } from '@/components/common/Button'
import { EmptyState, Spinner } from '@/components/common/ui'
import { useAuthModal } from '@/components/account/AuthModal'
import { useAuthStore } from '@/services/syncService'
import { t } from '@/localization'

declare global {
  interface Window {
    clarity?: (...args: unknown[]) => void
  }
}

/**
 * Guard for every /cloud page: requires a signed-in account, and pauses session recording
 * so account identifiers and findings are never captured by analytics.
 */
export default function CloudLayout() {
  const status = useAuthStore((s) => s.status)
  const showAuth = useAuthModal((s) => s.show)

  useEffect(() => {
    try {
      window.clarity?.('stop')
    } catch {
      /* analytics is optional */
    }
    return () => {
      try {
        window.clarity?.('start')
      } catch {
        /* analytics is optional */
      }
    }
  }, [])

  if (status === 'checking')
    return (
      <div className="flex min-h-[40vh] items-center justify-center gap-3 text-muted">
        <Spinner />
        {t.cloud.guard.checking}
      </div>
    )
  if (status === 'disabled') return <EmptyState icon={<ServerOff className="size-5" />} title={t.cloud.guard.disabledTitle} text={t.cloud.guard.disabledText} className="mt-10" />
  if (status !== 'user')
    return (
      <EmptyState
        icon={<CloudCog className="size-5" />}
        title={t.cloud.guard.signInTitle}
        text={t.cloud.guard.signInText}
        className="mt-10"
        action={
          <Button variant="primary" icon={<LogIn className="size-4" />} onClick={() => showAuth('login')}>
            {t.cloud.guard.signIn}
          </Button>
        }
      />
    )
  return (
    <div data-clarity-mask="true">
      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-aws/25 bg-aws/[0.06] px-4 py-2.5 text-sm">
        <span className="inline-flex items-center gap-1.5 font-medium text-aws">
          <FlaskConical className="size-4" />
          {t.cloud.beta.title}
        </span>
        <span className="text-muted">{t.cloud.beta.text}</span>
        <Link to="/cloud/data" className="ms-auto text-accent hover:underline">
          {t.cloud.beta.dataLink}
        </Link>
      </div>
      <Outlet />
      <FeedbackButton />
    </div>
  )
}
