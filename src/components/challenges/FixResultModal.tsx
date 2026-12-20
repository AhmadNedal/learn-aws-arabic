import { AlertTriangle, CheckCircle2, Crosshair, XCircle } from 'lucide-react'
import type { FixChallenge, FixEvaluation, FixProblem } from '@/services/fixEvaluator'
import { Modal } from '@/components/common/overlays'
import { Button, ButtonLink } from '@/components/common/Button'
import { Badge, ProgressRing } from '@/components/common/ui'
import { t } from '@/localization'

export function FixResultModal({
  open,
  onClose,
  challenge,
  evaluation,
  hintsUsed,
  onShow,
}: {
  open: boolean
  onClose: () => void
  challenge: FixChallenge | null
  evaluation: FixEvaluation | null
  hintsUsed: number
  onShow: (p: FixProblem) => void
}) {
  if (!challenge || !evaluation) return null
  const solved = new Set(evaluation.results.filter((r) => r.solved).map((r) => r.id))
  const color = evaluation.passed ? '#22C55E' : '#FF9900'
  const ordered = [...challenge.problems].sort((a, b) => Number(solved.has(a.id)) - Number(solved.has(b.id)))
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t.fix.resultTitle}
      description={challenge.title}
      footer={
        <>
          <ButtonLink to="/challenges" variant="ghost">
            {t.fix.tryAnother}
          </ButtonLink>
          <Button variant="primary" onClick={onClose}>
            {t.fix.backToBuilder}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center" data-fix-result={evaluation.passed ? 'passed' : 'failed'}>
        <ProgressRing value={evaluation.score} size={104} stroke={9} color={color}>
          <div className="text-center">
            <div className="text-2xl font-bold tabular-nums" data-fix-score>
              {evaluation.score}
            </div>
            <div className="text-[0.66rem] text-muted">/ 100</div>
          </div>
        </ProgressRing>
        <div className="text-center sm:text-start">
          <div className="text-lg font-semibold" style={{ color }}>
            {evaluation.passed ? t.fix.passed : t.fix.failed}
          </div>
          <div className="mt-1 flex flex-wrap justify-center gap-1.5 sm:justify-start">
            <Badge tone="success">{t.fix.progress(evaluation.solved, evaluation.total)}</Badge>
            <Badge>{t.fix.hintsUsed(hintsUsed)}</Badge>
          </div>
          <p className="mt-2 text-xs text-muted">{t.fix.passMark}</p>
        </div>
      </div>

      {evaluation.broken.length > 0 && (
        <div className="mt-5 rounded-xl border border-danger/40 bg-danger/10 p-3.5 text-sm" data-fix-broken>
          <div className="flex items-center gap-1.5 font-semibold text-danger-fg">
            <AlertTriangle className="size-4" />
            {t.fix.brokenTitle}
          </div>
          <p className="mt-1 text-danger-fg/90">{t.fix.brokenText}</p>
          <ul className="mt-1 list-disc ps-5 text-danger-fg/90">
            {evaluation.broken.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}

      <ul className="mt-5 space-y-2.5">
        {ordered.map((p) => {
          const ok = solved.has(p.id)
          return (
            <li key={p.id} className="rounded-xl border border-line p-3.5" data-fix-problem={ok ? 'solved' : 'missed'}>
              <div className="flex items-start gap-2">
                {ok ? <CheckCircle2 className="mt-0.5 size-4.5 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4.5 shrink-0 text-danger" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{p.title}</span>
                    <Badge tone={ok ? 'success' : 'danger'}>{ok ? t.fix.found : t.fix.missed}</Badge>
                    <Badge>{t.fix.pillars[p.pillar]}</Badge>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{p.explanation}</p>
                  {!ok &&
                    (p.services.length ? (
                      <Button size="sm" variant="secondary" className="mt-2" icon={<Crosshair className="size-4" />} onClick={() => onShow(p)} data-fix-show>
                        {t.fix.showOnCanvas}
                      </Button>
                    ) : (
                      <p className="mt-1.5 text-xs text-subtle">{t.fix.noServicesHint}</p>
                    ))}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
