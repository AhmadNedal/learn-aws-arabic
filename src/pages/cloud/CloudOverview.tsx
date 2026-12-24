import { Link } from 'react-router'
import { Info } from 'lucide-react'
import { CATEGORIES, SEVERITIES } from '@/cloud/model'
import { Card, EmptyState, SectionTitle, Spinner } from '@/components/common/ui'
import { ErrorNote, FindingCard, Notice, ScoreRing, Stat } from '@/components/cloud/common'
import { scoreColor, usd, useCloudData } from '@/components/cloud/helpers'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud

export default function CloudOverview() {
  const { connection, version } = useWorkspace()
  const { data, error, loading, reload } = useCloudData(async () => {
    const [o, f] = await Promise.all([cloudApi.overview(connection.id), cloudApi.findings(connection.id, { state: 'open' })])
    return { ...o, findings: f.findings }
  }, [connection.id, version])

  if (error) return <ErrorNote text={error} onRetry={reload} />
  if (loading && !data)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  if (!data?.summary) return <EmptyState icon={<Info className="size-5" />} title={c.scan.noScan} />
  const s = data.summary
  const sec = s.scores.security
  const sevCounts = s.findings.bySeverity

  return (
    <div className="space-y-8">
      <div className="grid gap-4 lg:grid-cols-[auto_1fr]">
        <Card className="flex flex-col items-center gap-3 p-6">
          <ScoreRing score={s.securityScore} size={132} label={c.overview.securityScore} />
          <div className="text-center text-xs text-muted">
            {c.overview.evaluated(sec.evaluated)}
            {sec.insufficientData + sec.unsupported > 0 && <span> · {c.overview.missingData(sec.insufficientData + sec.unsupported)}</span>}
          </div>
          <details className="max-w-xs text-xs text-muted">
            <summary className="cursor-pointer text-accent">{c.overview.scoreMethod}</summary>
            <p className="mt-2 leading-relaxed">{c.overview.scoreMethodText}</p>
          </details>
        </Card>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            label={c.overview.savings}
            value={usd(s.savings.monthlyUsd)}
            hint={s.savings.potentialMonthlyUsd > 0 ? c.overview.potential(usd(s.savings.potentialMonthlyUsd)) : c.overview.savingsYear(usd(s.savings.annualUsd))}
            tone="success"
          />
          <Stat
            label={c.overview.openFindings}
            value={s.findings.total}
            hint={SEVERITIES.filter((x) => sevCounts[x])
              .map((x) => `${c.severity[x]} ${sevCounts[x]}`)
              .join(' · ')}
          />
          <Stat label={c.overview.resources} value={s.resources} />
          <Stat label={c.overview.rules} value={s.rulesEvaluated} />
          <div className="sm:col-span-2 xl:col-span-4">
            <Notice>
              {c.overview.savingsNote}
              {s.savings.cappedBySpend && ` ${c.overview.savingsCapped}`}
            </Notice>
          </div>
        </div>
      </div>

      <section>
        <SectionTitle>{c.overview.categoryScores}</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {CATEGORIES.map((cat) => {
            const sc = s.scores[cat]
            return (
              <Link key={cat} to={`/cloud/${connection.id}/findings?category=${cat}`} className="card flex flex-col items-center gap-2 p-4 hover:border-aws/40">
                <ScoreRing score={sc.score} size={64} />
                <div className="text-sm font-medium">{c.category[cat]}</div>
                <div className="text-xs text-muted">{sc.score === null ? c.overview.notScored : <bdi dir="ltr">{`${sc.failed + sc.needsReview} / ${sc.evaluated}`}</bdi>}</div>
              </Link>
            )
          })}
        </div>
      </section>

      {data.history.length > 1 && (
        <section>
          <SectionTitle>{c.overview.trend}</SectionTitle>
          <Card className="flex items-end gap-2 p-4" dir="ltr">
            {data.history.map((h) => (
              <div key={h.at} className="flex flex-1 flex-col items-center gap-1" title={new Date(h.at).toLocaleString('ar')}>
                <div className="w-full rounded-t" style={{ height: `${Math.max(4, h.securityScore ?? 0)}px`, background: scoreColor(h.securityScore) }} />
                <span className="text-[0.65rem] text-subtle tabular-nums">{h.securityScore ?? '—'}</span>
              </div>
            ))}
          </Card>
        </section>
      )}

      <section>
        <SectionTitle
          action={
            <Link to={`/cloud/${connection.id}/findings`} className="text-sm text-accent hover:underline">
              {c.overview.viewAll}
            </Link>
          }
        >
          {c.overview.topFindings}
        </SectionTitle>
        {data.findings.length === 0 ? (
          <p className="text-sm text-muted">{c.overview.noFindings}</p>
        ) : (
          <div className="space-y-3">
            {data.findings.slice(0, 6).map((f) => (
              <FindingCard key={f.id} f={f} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
