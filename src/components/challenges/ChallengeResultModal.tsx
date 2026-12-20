import { CheckCircle2, Sparkles, XCircle } from 'lucide-react'
import type { AnalysisResult, Challenge } from '@/types'
import type { ChallengeEvaluation } from '@/services/challengeEvaluator'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { Badge, ProgressRing } from '@/components/common/ui'
import { t } from '@/localization'

export function ChallengeResultModal({
  open,
  onClose,
  challenge,
  evaluation,
  analysis,
  onOpenAnalysis,
}: {
  open: boolean
  onClose: () => void
  challenge: Challenge | null
  evaluation: ChallengeEvaluation | null
  analysis: AnalysisResult | null
  onOpenAnalysis: () => void
}) {
  if (!challenge || !evaluation) return null
  const color = evaluation.passed ? '#22C55E' : '#FF9900'
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t.challenges.resultTitle}
      description={challenge.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.challenges.backToBuilder}
          </Button>
          <Button variant="accent" icon={<Sparkles className="size-4" />} onClick={onOpenAnalysis}>
            {t.challenges.openAnalysis}
          </Button>
        </>
      }
    >
      <div className="space-y-6 p-6">
        <div className="flex items-center gap-5">
          <ProgressRing value={evaluation.score} size={92} stroke={8} color={color}>
            <span className="text-2xl font-bold tabular-nums">{evaluation.score}</span>
          </ProgressRing>
          <div>
            <h3 className="text-lg font-semibold" style={{ color }}>
              {evaluation.passed ? t.challenges.passed : t.challenges.failed}
            </h3>
            <p className="mt-1 text-sm text-muted">{t.challenges.passMark}</p>
          </div>
        </div>

        <section>
          <h4 className="mb-3 text-sm font-semibold">{t.challenges.checks}</h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {evaluation.results.map((r) => (
              <div key={r.check.id} className="flex items-center gap-2.5 rounded-xl border border-line px-3.5 py-2.5 text-sm">
                {r.passed ? <CheckCircle2 className="size-4.5 shrink-0 text-success" /> : <XCircle className="size-4.5 shrink-0 text-danger" />}
                <span className="flex-1 leading-relaxed">{r.check.label}</span>
                <span className="text-xs text-subtle tabular-nums">{r.check.weight}</span>
              </div>
            ))}
          </div>
        </section>

        {analysis && analysis.issues.length > 0 && (
          <section>
            <h4 className="mb-3 text-sm font-semibold">{t.challenges.feedback}</h4>
            <ul className="space-y-2">
              {analysis.issues.slice(0, 5).map((i) => (
                <li key={i.id} className="rounded-xl border border-line bg-card px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{i.title}</span>
                    <Badge tone={i.severity === 'critical' ? 'danger' : i.severity === 'high' ? 'warning' : 'neutral'}>{t.analyzer.severity[i.severity]}</Badge>
                  </div>
                  <p className="mt-1 text-[0.82rem] leading-relaxed text-muted">{i.description}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}
