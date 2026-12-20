import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useUiStore } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { Button, IconButton } from './Button'

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'
  className?: string
}) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    const id = window.setTimeout(() => panelRef.current?.querySelector<HTMLElement>('[data-autofocus], input, button')?.focus(), 30)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearTimeout(id)
      prev?.focus?.()
    }
  }, [open, onClose])

  const widths = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-5xl', full: 'max-w-[min(1400px,96vw)]' }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true">
          <motion.div className="absolute inset-0 bg-[#03050b]/70 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            ref={panelRef}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className={cn('relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line-strong bg-panel-2 shadow-[var(--shadow-pop)] sm:rounded-2xl', widths[size], className)}
          >
            {(title || description) && (
              <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
                <div>
                  {title && <h2 className="text-lg font-semibold">{title}</h2>}
                  {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
                </div>
                <IconButton label={t.common.close} onClick={onClose} side="bottom">
                  <X className="size-4.5" />
                </IconButton>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-tint/[0.015] px-6 py-4">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function ConfirmDialog() {
  const confirm = useUiStore((s) => s.confirm)
  const close = useUiStore((s) => s.closeConfirm)
  return (
    <Modal
      open={Boolean(confirm)}
      onClose={() => close('cancel')}
      size="sm"
      title={
        <span className="flex items-center gap-2.5">
          {confirm?.danger && <AlertTriangle className="size-5 text-danger" />}
          {confirm?.title}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => close('cancel')}>
            {confirm?.cancelLabel ?? t.common.cancel}
          </Button>
          {confirm?.altLabel && (
            <Button variant="secondary" onClick={() => close('alt')}>
              {confirm.altLabel}
            </Button>
          )}
          <Button data-autofocus variant={confirm?.danger ? 'danger' : 'primary'} onClick={() => close('confirm')}>
            {confirm?.confirmLabel ?? t.common.confirm}
          </Button>
        </>
      }
    >
      <p className="px-6 py-5 text-sm leading-relaxed text-muted">{confirm?.message}</p>
    </Modal>
  )
}

export function Toaster() {
  const toasts = useUiStore((s) => s.toasts)
  const dismiss = useUiStore((s) => s.dismissToast)
  const icons = {
    success: <CheckCircle2 className="size-4.5 text-success" />,
    error: <XCircle className="size-4.5 text-danger" />,
    info: <Info className="size-4.5 text-accent" />,
  }
  return createPortal(
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[90] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            className="pointer-events-auto flex items-center gap-3 rounded-xl border border-line-strong bg-pop/95 px-4 py-3 text-sm shadow-[var(--shadow-pop)] backdrop-blur"
          >
            {icons[toast.kind]}
            <span className="flex-1 leading-relaxed">{toast.message}</span>
            <button className="text-subtle hover:text-fg" onClick={() => dismiss(toast.id)} aria-label={t.common.close}>
              <X className="size-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>,
    document.body,
  )
}
