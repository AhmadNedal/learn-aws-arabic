import { Link } from 'react-router'
import { Wallet } from 'lucide-react'
import { Card, EmptyState, Ltr, SectionTitle, Spinner } from '@/components/common/ui'
import { BarChart, ErrorNote, Notice, Stat } from '@/components/cloud/common'
import { usd, useCloudData } from '@/components/cloud/helpers'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.costs

export default function CloudCosts() {
  const { connection, version } = useWorkspace()
  const { data, error, loading, reload } = useCloudData(async () => {
    const [costs, overview] = await Promise.all([cloudApi.costs(connection.id), cloudApi.overview(connection.id)])
    return { costs, savings: overview.summary?.savings ?? null }
  }, [connection.id, version])

  if (error) return <ErrorNote text={error} onRetry={reload} />
  if (loading && !data)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  if (!data) return null
  const { costs, savings } = data

  const savingsBlock = savings && savings.monthlyUsd > 0 && (
    <section>
      <SectionTitle
        action={
          <Link to={`/cloud/${connection.id}/findings?category=cost`} className="text-sm text-accent hover:underline">
            {c.overview.viewAll}
          </Link>
        }
      >
        {k.savings}
      </SectionTitle>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={c.overview.savings} value={usd(savings.monthlyUsd)} hint={c.overview.savingsYear(usd(savings.annualUsd))} tone="success" />
        {Object.entries(savings.byService)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([svc, v]) => (
            <Stat key={svc} label={svc.toUpperCase()} value={usd(v)} />
          ))}
      </div>
    </section>
  )

  if (!costs.enabled)
    return (
      <div className="space-y-8">
        <EmptyState icon={<Wallet className="size-5" />} title={k.disabledTitle} text={k.disabledText} />
        {savingsBlock}
      </div>
    )
  if (!costs.summary)
    return (
      <div className="space-y-6">
        {costs.meta?.status === 'failed' ? <ErrorNote text={k.failed + ((c.errors as Record<string, string>)[costs.meta.errorCode ?? ''] ?? costs.meta.errorCode ?? '')} /> : <Notice>{k.noData}</Notice>}
        {savingsBlock}
      </div>
    )

  const s = costs.summary
  const anomalyDays = new Set(costs.anomalies.map((a) => costs.daily.findIndex((d) => d.day === a.day)))
  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={k.last30}
          value={usd(s.last30)}
          hint={s.changePct !== null ? `${s.changePct > 0 ? '+' : ''}${s.changePct}% ${k.previous30}` : undefined}
          tone={s.changePct !== null && s.changePct > 10 ? 'danger' : undefined}
        />
        <Stat label={k.mtd} value={usd(s.monthToDate)} />
        <Stat label={k.forecast} value={usd(costs.forecast?.monthEnd)} hint={costs.forecast ? (costs.forecast.method === 'cost_explorer' ? k.forecastCe : k.forecastNaive) : undefined} />
        <Stat label={c.overview.savings} value={usd(savings?.monthlyUsd ?? 0)} tone="success" />
      </div>
      <section>
        <SectionTitle>{k.daily}</SectionTitle>
        <Card className="p-4">
          <BarChart values={costs.daily.map((d) => d.amount)} labels={costs.daily.map((d) => d.day)} highlight={anomalyDays} />
        </Card>
      </section>
      <section>
        <SectionTitle>{k.anomalies}</SectionTitle>
        {costs.anomalies.length === 0 ? (
          <p className="text-sm text-muted">{k.noAnomalies}</p>
        ) : (
          <div className="space-y-3">
            {costs.anomalies.map((a) => (
              <Card key={a.day} className="p-4 text-sm">
                <p>{k.anomalyText(a.day, usd(a.amount), usd(a.baseline))}</p>
                <div className="mt-2 text-xs text-muted">
                  {k.drivers}:{' '}
                  {a.topServices.map((x) => (
                    <span key={x.service} className="me-3">
                      <Ltr>{x.service}</Ltr> {usd(x.amount)}
                    </span>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <SectionTitle>{k.byService}</SectionTitle>
          <Card className="divide-y divide-line">
            {s.byService.map((x) => (
              <div key={x.service} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <Ltr className="truncate">{x.service}</Ltr>
                <span className="shrink-0 tabular-nums">
                  {usd(x.amount)} <span className="text-xs text-subtle">({x.share}%)</span>
                </span>
              </div>
            ))}
          </Card>
        </section>
        <section>
          <SectionTitle>{k.byRegion}</SectionTitle>
          <Card className="divide-y divide-line">
            {s.byRegion.map((x) => (
              <div key={x.region} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <Ltr>{x.region}</Ltr>
                <span className="tabular-nums">{usd(x.amount)}</span>
              </div>
            ))}
          </Card>
        </section>
      </div>
      {savingsBlock}
      {costs.meta && (
        <p className="text-xs text-subtle">
          {k.collectedAt}: {new Date(costs.meta.lastCollectedAt).toLocaleString('ar')} · {k.requests(costs.meta.requestsUsed)}
        </p>
      )}
    </div>
  )
}
