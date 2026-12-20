import type { ReactNode } from 'react'
import { cn } from '@/utils/cn'

type Side = 'top' | 'bottom' | 'start' | 'end'

const sideClass: Record<Side, string> = {
  bottom: 'top-full mt-2 left-1/2 -translate-x-1/2',
  top: 'bottom-full mb-2 left-1/2 -translate-x-1/2',
  start: 'end-full me-2 top-1/2 -translate-y-1/2',
  end: 'start-full ms-2 top-1/2 -translate-y-1/2',
}

/** تلميح خفيف يظهر عند المرور أو التركيز */
export function Tooltip({ label, side = 'bottom', children, className }: { label: ReactNode; side?: Side; children: ReactNode; className?: string }) {
  return (
    <span className={cn('group/tt relative inline-flex', className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute z-50 rounded-lg border border-line-strong bg-pop px-2.5 py-1 text-xs leading-relaxed whitespace-nowrap text-fg opacity-0 shadow-[var(--shadow-pop)] transition-opacity duration-150 group-hover/tt:opacity-100 group-has-[:focus-visible]/tt:opacity-100',
          sideClass[side],
        )}
      >
        {label}
      </span>
    </span>
  )
}
