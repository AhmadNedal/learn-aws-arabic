/**
 * Small building blocks of the lab pages.
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { BookOpen, CheckCircle2, Circle } from 'lucide-react'
import { Badge, Card, Toggle } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const L = t.cloud.lab

export function Mission({ title, text, done, steps, footer }: { title: string; text: string; done: boolean; steps: { id: string; done: boolean; label: string }[]; footer?: ReactNode }) {
  return (
    <Card className={cn('p-5', done && 'border-success/40')}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {done && <Badge tone="success">{L.missions.done}</Badge>}
      </div>
      <p className="mb-3 text-sm text-muted">{text}</p>
      <ul className="space-y-1.5 text-sm">
        {steps.map((s) => (
          <li key={s.id} className={cn('flex items-center gap-2', s.done ? 'text-fg' : 'text-muted')}>
            {s.done ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-subtle" />}
            {s.label}
          </li>
        ))}
      </ul>
      {footer && <div className="mt-3">{footer}</div>}
    </Card>
  )
}


export function Setting({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 p-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </label>
  )
}


export function Choice({ on, onClick, title, hint, aside }: { on: boolean; onClick: () => void; title: ReactNode; hint?: ReactNode; aside?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-start transition-colors', on ? 'border-aws/60 bg-aws-soft' : 'border-line hover:border-line-strong')}>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      {aside}
    </button>
  )
}


export function Check({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 rounded-xl border border-line p-3', disabled && 'opacity-60')}>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      <Toggle checked={checked} onChange={(v) => !disabled && onChange(v)} label={label} />
    </label>
  )
}


/** Link from a lab section to the matching service page, so practice and learning stay one click apart. */
export function LearnLink({ serviceId, name }: { serviceId: string; name: string }) {
  return (
    <Link to={`/services/${serviceId}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline">
      <BookOpen className="size-3.5" />
      {L.learn(name)}
    </Link>
  )
}
