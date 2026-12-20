import { useState } from 'react'
import { CheckCircle2, ChevronDown, CircleDashed, Lightbulb, LogOut, Send, Wrench } from 'lucide-react'
import type { FixChallenge, FixEvaluation } from '@/services/fixEvaluator'
import { Button } from '@/components/common/Button'
import { DifficultyBadge } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export function FixBanner({
  challenge,
  evaluation,
  hinted,
  onHint,
  onSubmit,
  onExit,
}: {
  challenge: FixChallenge
  evaluation: FixEvaluation
  hinted: string[]
  onHint: () => void
  onSubmit: () => void
  onExit: () => void
}) {
  const [open, setOpen] = useState(false)
  const solved = new Set(evaluation.results.filter((r) => r.solved).map((r) => r.id))
  const hintsLeft = challenge.problems.filter((p) => !solved.has(p.id) && !hinted.includes(p.id)).length
  return (
    <div className="shrink-0 border-b border-accent/25 bg-[linear-gradient(90deg,rgb(124_140_255/0.1),rgb(124_140_255/0.02))]" data-fix-banner>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15">
          <Wrench className="size-4 text-accent-fg" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.7rem] text-accent-fg">{t.fix.badge}</div>
          <div className="truncate text-sm font-semibold">{challenge.title}</div>
        </div>
        <div className="flex items-center gap-2" data-fix-progress={`${evaluation.solved}/${evaluation.total}`}>
          <div className="flex gap-1" aria-hidden>
            {evaluation.results.map((r) => (
              <span key={r.id} className={cn('h-1.5 w-4 rounded-full transition-colors', r.solved ? 'bg-success' : 'bg-tint/15')} />
            ))}
          </div>
          <span className="text-xs font-medium text-muted">{t.fix.progress(evaluation.solved, evaluation.total)}</span>
        </div>
        <DifficultyBadge level={challenge.difficulty} />
        <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} iconEnd={<ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />} data-fix-toggle>
          {t.fix.scenario}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onHint()
            setOpen(true)
          }}
          disabled={hintsLeft === 0}
          icon={<Lightbulb className="size-4" />}
          title={t.fix.hintCost}
          data-fix-hint
        >
          {t.fix.hint}
        </Button>
        <Button size="sm" variant="ghost" onClick={onExit} icon={<LogOut className="size-4" />}>
          {t.fix.exit}
        </Button>
        <Button size="sm" variant="primary" onClick={onSubmit} icon={<Send className="size-4" />} data-fix-submit>
          {t.fix.submit}
        </Button>
      </div>
      {open && (
        <div className="grid gap-5 border-t border-accent/10 px-4 py-4 text-sm md:grid-cols-2" data-fix-details>
          <div>
            <h4 className="mb-1.5 text-xs font-semibold text-muted">{t.fix.scenario}</h4>
            <p className="leading-relaxed text-fg/90">{challenge.scenario}</p>
            <h4 className="mt-3 mb-1.5 text-xs font-semibold text-muted">{t.fix.keepTitle}</h4>
            <ul className="list-disc space-y-1 ps-4 leading-relaxed marker:text-success">
              {challenge.keep.map((k) => (
                <li key={k.label}>{k.label}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <h4 className="text-xs font-semibold text-muted">{t.fix.hintsTitle}</h4>
              <span className="text-[0.7rem] text-subtle">
                {t.fix.hintsLeft(hintsLeft)} · {t.fix.hintCost}
              </span>
            </div>
            <ul className="space-y-1.5">
              {challenge.problems.map((p, i) => {
                const done = solved.has(p.id)
                return (
                  <li key={p.id} className={cn('flex items-start gap-2 rounded-lg px-2.5 py-1.5', done ? 'bg-success/[0.07]' : 'bg-tint/[0.03]')} data-fix-item={done ? 'solved' : 'open'}>
                    {done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-subtle" />}
                    <div className="min-w-0">
                      <div className={cn('font-medium', done ? 'text-success-fg' : 'text-muted')}>{done ? p.title : t.fix.hidden(i + 1)}</div>
                      {!done && hinted.includes(p.id) && (
                        <p className="mt-0.5 flex items-start gap-1 text-[0.78rem] leading-relaxed text-warning-fg" data-fix-hint-text>
                          <Lightbulb className="mt-0.5 size-3.5 shrink-0" />
                          {p.hint}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
