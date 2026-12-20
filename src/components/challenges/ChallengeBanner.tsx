import { useState } from 'react'
import { ChevronDown, Eye, EyeOff, LogOut, Send, Trophy } from 'lucide-react'
import type { Challenge } from '@/types'
import { Button } from '@/components/common/Button'
import { DifficultyBadge } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { serviceById } from '@/data/awsServices'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export function ChallengeBanner({ challenge, onSubmit, onExit, hints, onToggleHints }: { challenge: Challenge; onSubmit: () => void; onExit: () => void; hints: boolean; onToggleHints: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="shrink-0 border-b border-warning/20 bg-[linear-gradient(90deg,rgb(245_158_11/0.08),rgb(245_158_11/0.02))]">
      <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-warning/15">
          <Trophy className="size-4 text-warning" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.7rem] text-warning">{t.builder.challengeMode}</div>
          <div className="truncate text-sm font-semibold">{challenge.title}</div>
        </div>
        <DifficultyBadge level={challenge.difficulty} />
        <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} iconEnd={<ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />}>
          {t.builder.requirements}
        </Button>
        <Button size="sm" variant="ghost" onClick={onToggleHints} icon={hints ? <EyeOff className="size-4" /> : <Eye className="size-4" />}>
          {hints ? t.builder.hideHints : t.builder.showHints}
        </Button>
        <Button size="sm" variant="ghost" onClick={onExit} icon={<LogOut className="size-4" />}>
          {t.builder.exitChallenge}
        </Button>
        <Button size="sm" variant="primary" onClick={onSubmit} icon={<Send className="size-4" />}>
          {t.builder.submitChallenge}
        </Button>
      </div>
      {open && (
        <div className="grid gap-4 border-t border-warning/10 px-4 py-4 text-sm md:grid-cols-3">
          <div className="md:col-span-1">
            <h4 className="mb-1.5 text-xs font-semibold text-muted">{t.challenges.scenario}</h4>
            <p className="leading-relaxed text-fg/90">{challenge.scenario}</p>
          </div>
          <div>
            <h4 className="mb-1.5 text-xs font-semibold text-muted">{t.challenges.requirements}</h4>
            <ul className="list-disc space-y-1 ps-4 leading-relaxed marker:text-warning">
              {challenge.requirements.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="mb-1.5 text-xs font-semibold text-muted">{t.challenges.constraints}</h4>
            <ul className="list-disc space-y-1 ps-4 leading-relaxed marker:text-subtle">
              {challenge.constraints.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {hints && (
        <div className="flex flex-wrap items-center gap-2 border-t border-warning/10 px-4 py-2.5">
          <span className="text-xs text-muted">{t.challenges.suggested}:</span>
          {challenge.suggestedServices.map((id) => (
            <span key={id} className="flex items-center gap-1.5 rounded-lg border border-line bg-card py-0.5 ps-0.5 pe-2 text-xs">
              <ServiceIcon serviceId={id} size={18} />
              <bdi dir="ltr">{serviceById[id]?.shortName}</bdi>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
