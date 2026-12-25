import { useState } from 'react'
import { Link } from 'react-router'
import { Activity } from 'lucide-react'
import { Badge, Card, Ltr, PageHeader, Spinner } from '@/components/common/ui'
import { ErrorNote, Stat } from '@/components/cloud/common'
import { useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type FeedbackItem, type PlatformMetrics } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const c = t.cloud
const a = c.admin
const RANGES = [7, 30, 90] as const

const secs = (ms: number) => (ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`)
const fmt = (n: number) => n.toLocaleString('en-US')

function Daily({ rows }: { rows: PlatformMetrics['scans']['daily'] }) {
  const max = Math.max(1, ...rows.map((r) => r.total))
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">{a.noScans}</p>
  return (
    <div className="flex h-36 items-end gap-1" dir="ltr">
      {rows.map((r) => (
        <div key={r.day} className="flex h-full max-w-10 flex-1 flex-col justify-end" title={`${r.day}: ${r.succeeded} / ${r.partial} / ${r.failed}`}>
          <div className="w-full rounded-t bg-danger/70" style={{ height: `${(r.failed / max) * 100}%` }} />
          <div className="w-full bg-warning/70" style={{ height: `${(r.partial / max) * 100}%` }} />
          <div className={cn('w-full bg-success/70', !r.failed && !r.partial && 'rounded-t')} style={{ height: `${(r.succeeded / max) * 100}%` }} />
        </div>
      ))}
    </div>
  )
}

function Feedback() {
  const { data } = useCloudData(() => cloudApi.adminFeedback(), [])
  if (!data) return null
  const total = Object.values(data.counts).reduce((x, y) => x + y, 0)
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{a.feedback}</h2>
        <span className="text-xs text-muted">{a.feedbackSummary(total, data.averageRating)}</span>
        <span className="ms-auto flex flex-wrap gap-1">
          {Object.entries(data.counts).map(([k, n]) => (
            <Badge key={k}>{`${c.feedback.categories[k as FeedbackItem['category']] ?? k} · ${n}`}</Badge>
          ))}
        </span>
      </div>
      {data.items.length === 0 ? (
        <p className="text-sm text-muted">{a.noFeedback}</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.items.map((f) => (
            <li key={f.id} className="space-y-1 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Badge tone={f.category === 'wrong_finding' || f.category === 'bug' ? 'warning' : 'neutral'}>{c.feedback.categories[f.category]}</Badge>
                {f.rating !== null && <Ltr className="text-aws">{'★'.repeat(f.rating) + '☆'.repeat(5 - f.rating)}</Ltr>}
                <span>{new Date(f.createdAt).toLocaleString('ar')}</span>
                {f.page && (
                  <span>
                    {a.feedbackPage}: <Ltr className="font-mono">{f.page}</Ltr>
                  </span>
                )}
                <span className="ms-auto">{f.email ? <Ltr>{f.email}</Ltr> : a.feedbackAnonymous}</span>
              </div>
              <p className="whitespace-pre-wrap">{f.message}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Aggregate health of all scans, for the platform operator only (the API answers 404 to anyone else). */
export default function CloudAdmin() {
  const [days, setDays] = useState<number>(7)
  const { data, error, loading, reload } = useCloudData(() => cloudApi.adminMetrics(days), [days])
  const m = data?.metrics

  return (
    <div>
      <PageHeader
        eyebrow={<Badge tone="aws">{c.brand}</Badge>}
        title={a.title}
        subtitle={a.subtitle}
        actions={
          <div className="flex gap-1 rounded-lg border border-line p-1">
            {RANGES.map((d) => (
              <button key={d} type="button" onClick={() => setDays(d)} className={cn('rounded-md px-3 py-1 text-sm', days === d ? 'bg-card-2 text-fg' : 'text-muted')} aria-pressed={days === d}>
                {a.range(d)}
              </button>
            ))}
          </div>
        }
      />
      {error && (error === c.errors.not_found ? <p className="py-12 text-center text-muted">{a.forbidden}</p> : <ErrorNote text={error} onRetry={reload} />)}
      {loading && !m && (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      )}
      {m && (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={a.scans} value={fmt(m.scans.total)} hint={a.byStatus(m.scans.byStatus.succeeded ?? 0, m.scans.byStatus.partial ?? 0, m.scans.byStatus.failed ?? 0)} />
            <Stat
              label={a.successRate}
              value={m.scans.successRate === null ? '—' : `${Math.round(m.scans.successRate * 100)}%`}
              tone={m.scans.successRate !== null && m.scans.successRate < 0.8 ? 'danger' : 'success'}
              hint={a.successHint}
            />
            <Stat label={a.duration} value={<Ltr>{`${secs(m.scans.durationMs.p50)} / ${secs(m.scans.durationMs.p95)}`}</Ltr>} hint={a.durationHint(m.scans.durationMs.samples)} />
            <Stat label={a.connections} value={fmt(Object.values(m.connections.byStatus).reduce((x, y) => x + y, 0))} hint={a.users(m.connections.users)} />
          </div>

          <Card className="p-5">
            <h2 className="mb-1 font-semibold">{a.daily}</h2>
            <p className="mb-4 text-xs text-muted">{a.dailyLegend}</p>
            <Daily rows={m.scans.daily} />
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="mb-3 font-semibold">{a.problems}</h2>
              {m.stages.problems.length === 0 ? (
                <p className="text-sm text-muted">{a.noProblems}</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="text-subtle">
                    <tr>
                      <th className="py-1.5 text-start font-medium">{c.scan.collector}</th>
                      <th className="py-1.5 text-start font-medium">{c.scan.error}</th>
                      <th className="py-1.5 ps-3 text-start font-medium">{a.count}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.stages.problems.map((p) => (
                      <tr key={`${p.collector}${p.status}${p.code}${p.operation}`} className="border-t border-line">
                        <td className="py-1.5">{(c.collectors as Record<string, string>)[p.collector] ?? p.collector}</td>
                        <td className="py-1.5">
                          <span className="flex flex-col">
                            <span>{(c.errors as Record<string, string>)[p.code] ?? (p.code ? <Ltr className="font-mono text-end">{p.code}</Ltr> : c.scan.stage[p.status as keyof typeof c.scan.stage])}</span>
                            {p.operation && <Ltr className="font-mono break-all text-end text-muted">{p.operation}</Ltr>}
                          </span>
                        </td>
                        <td className="py-1.5 ps-3 tabular-nums">{p.n}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {m.scans.failures.length > 0 && (
                <div className="mt-4">
                  <h3 className="mb-2 text-sm font-medium">{a.scanFailures}</h3>
                  <ul className="space-y-1 text-xs">
                    {m.scans.failures.map((f) => (
                      <li key={f.code} className="flex justify-between gap-3">
                        <span>{(c.errors as Record<string, string>)[f.code] ?? <Ltr className="font-mono">{f.code}</Ltr>}</span>
                        <span className="tabular-nums">{f.n}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>

            <Card className="p-5">
              <h2 className="mb-3 font-semibold">{a.usage}</h2>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {(
                  [
                    [a.awsRequests, fmt(m.requests.http), 'ltr'],
                    [a.stsRequests, fmt(m.requests.sts), 'ltr'],
                    [a.retries, fmt(m.requests.retries), 'ltr'],
                    [a.throttled, fmt(m.requests.throttled), 'ltr'],
                    [a.errors, fmt(m.requests.serverErrors + m.requests.clientErrors + m.requests.networkErrors), 'ltr'],
                    [a.maxStep, `${fmt(m.requests.maxStepHttp)} · ${secs(m.requests.maxStepMs)}`, 'ltr'],
                    [a.d1Queries, fmt(m.d1.queries), 'ltr'],
                    [a.d1Rows, `${fmt(m.d1.rowsRead)} / ${fmt(m.d1.rowsWritten)}`, 'ltr'],
                    [a.avgScan, a.avgScanValue(m.scans.average.resources, m.scans.average.findings, m.scans.average.stages), 'rtl'],
                    [a.costExplorer, fmt(m.requests.costExplorerCalls), 'ltr'],
                  ] as const
                ).map(([label, value, dir]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted">{label}</dt>
                    <dd className="tabular-nums">{dir === 'rtl' ? value : <Ltr>{value}</Ltr>}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-xs text-subtle">{a.usageNote}</p>
            </Card>
          </div>
          <Feedback />
          <p className="flex items-center gap-2 text-xs text-subtle">
            <Activity className="size-3.5" />
            {a.privacy}
            <Link to="/cloud" className="ms-auto text-accent">
              {a.back}
            </Link>
          </p>
        </div>
      )}
    </div>
  )
}
