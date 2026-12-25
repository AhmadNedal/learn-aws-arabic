import { useState } from 'react'
import { CheckCircle2, CircleAlert, CircleX } from 'lucide-react'
import { Badge, Card, Ltr, Spinner } from '@/components/common/ui'
import { ErrorNote } from '@/components/cloud/common'
import { useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type CheckState, type ScanVerification, type ScanView } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.scan

/** Known codes are explained in Arabic with the code kept for support; unknown codes (AWS error names) are shown as is. */
function StageReason({ code, operation }: { code: string; operation?: string | null }) {
  const text = (c.errors as Record<string, string>)[code]
  return (
    <span className="flex flex-col gap-0.5">
      {text ? <span title={code}>{text}</span> : <Ltr className="font-mono">{code}</Ltr>}
      {operation && (
        <span className="text-xs text-muted" title={k.failedCall}>
          <Ltr className="font-mono break-all">{operation}</Ltr>
        </span>
      )}
    </span>
  )
}

const tone = (s: string) =>
  (s === 'succeeded' ? 'success' : s === 'partial' || s === 'skipped' ? 'warning' : s === 'failed' || s === 'insufficient_permission' ? 'danger' : 'neutral') as 'success' | 'warning' | 'danger' | 'neutral'

const CHECK_ICON: Record<CheckState, typeof CheckCircle2> = { pass: CheckCircle2, warn: CircleAlert, fail: CircleX }
const CHECK_COLOR: Record<CheckState, string> = { pass: 'text-success', warn: 'text-warning', fail: 'text-danger' }

/** Pilot acceptance checks for one finished scan: what Sahaba called, whether it was all read-only, and what is missing. */
function Verification({ v }: { v: ScanVerification }) {
  const vt = k.verify
  return (
    <div className="border-b border-line p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{vt.title}</h3>
        <Badge tone={v.state === 'pass' ? 'success' : v.state === 'warn' ? 'warning' : 'danger'}>{vt.state[v.state]}</Badge>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {v.checks.map((ch) => {
          const Icon = CHECK_ICON[ch.state]
          return (
            <li key={ch.id} className="flex gap-2 rounded-lg border border-line p-2.5 text-xs">
              <Icon className={cn('mt-0.5 size-4 shrink-0', CHECK_COLOR[ch.state])} aria-hidden />
              <div className="min-w-0 space-y-1">
                <p className="font-medium">{vt.check[ch.id].title}</p>
                <p className="text-muted">{vt.check[ch.id].detail(ch.values)}</p>
                {ch.items.length > 0 && (
                  <p className="flex flex-wrap gap-1">
                    {ch.items.map((x) => (
                      <Ltr key={x} className="rounded bg-card-2 px-1.5 py-0.5 font-mono">
                        {x}
                      </Ltr>
                    ))}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Stages({ scan }: { scan: ScanView }) {
  const { data, error } = useCloudData(() => cloudApi.scan(scan.id), [scan.id])
  if (error) return <ErrorNote text={error} />
  if (!data)
    return (
      <div className="flex justify-center py-4">
        <Spinner />
      </div>
    )
  return (
    <>
      {data.verification && <Verification v={data.verification} />}
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-subtle">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{k.collector}</th>
            <th className="px-3 py-2 text-start font-medium">{k.region}</th>
            <th className="px-3 py-2 text-start font-medium" />
            <th className="px-3 py-2 text-start font-medium">{k.items}</th>
            <th className="px-3 py-2 text-start font-medium">{k.error}</th>
            <th className="px-3 py-2 text-start font-medium">{k.duration}</th>
          </tr>
        </thead>
        <tbody>
          {data.stages.map((s) => (
            <tr key={`${s.region}${s.collector}`} className="border-t border-line">
              <td className="px-3 py-1.5">{(c.collectors as Record<string, string>)[s.collector] ?? s.collector}</td>
              <td className="px-3 py-1.5">{s.region === 'global' ? c.common.global : <Ltr>{s.region}</Ltr>}</td>
              <td className="px-3 py-1.5">
                <Badge tone={tone(s.status)}>{k.stage[s.status]}</Badge>
              </td>
              <td className="px-3 py-1.5 tabular-nums">{s.itemCount}</td>
              <td className="px-3 py-1.5">{s.errorCode ? <StageReason code={s.errorCode} operation={s.errorOperation} /> : '—'}</td>
              <td className="px-3 py-1.5 tabular-nums">
                <Ltr>{`${((s.finishedAt - s.startedAt) / 1000).toFixed(1)}s`}</Ltr>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  )
}

export default function CloudScans() {
  const { connection, version } = useWorkspace()
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, reload } = useCloudData(() => cloudApi.scans(connection.id), [connection.id, version])
  if (error) return <ErrorNote text={error} onRetry={reload} />
  if (loading && !data)
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    )
  if (!data?.scans.length) return <p className="py-12 text-center text-muted">{k.noScan}</p>
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{k.history}</h2>
      {data.scans.map((s) => (
        <Card key={s.id} className="overflow-hidden">
          <button
            type="button"
            className={cn('flex w-full flex-wrap items-center gap-3 p-4 text-start', open === s.id && 'border-b border-line')}
            onClick={() => setOpen(open === s.id ? null : s.id)}
            aria-expanded={open === s.id}
          >
            <Badge tone={tone(s.status)}>{k.status[s.status]}</Badge>
            <span className="text-sm">{new Date(s.createdAt).toLocaleString('ar')}</span>
            <span className="text-xs text-muted">
              {k.resources}: {s.resourceCount} · {k.findings}: {s.findingCount} · <Ltr>{s.regions.join(', ')}</Ltr>
            </span>
            {s.error && <span className="text-xs text-danger">{(c.errors as Record<string, string>)[s.error] ?? s.error}</span>}
            <span className="ms-auto text-xs text-accent">{k.stages}</span>
          </button>
          {open === s.id && <Stages scan={s} />}
        </Card>
      ))}
    </div>
  )
}
