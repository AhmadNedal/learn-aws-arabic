import { useParams } from 'react-router'
import { Printer } from 'lucide-react'
import type { WaAssessment } from '@/cloud/assessment'
import type { CostSummary } from '@/cloud/analytics'
import { CATEGORIES } from '@/cloud/model'
import { Button, ButtonLink } from '@/components/common/Button'
import { Ltr, Spinner } from '@/components/common/ui'
import { ErrorNote } from '@/components/cloud/common'
import { ruleText, typeLabel, usd, useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type FindingView, type ScoreSummary } from '@/services/cloudApi'
import { t } from '@/localization'

const c = t.cloud
const k = c.report

interface Report {
  generatedAt: string
  connection: { label: string; awsAccountId: string | null; regions: string[] }
  summary: ScoreSummary | null
  wellArchitected: WaAssessment | null
  costs: CostSummary | null
  findings: FindingView[]
}

/** Printable report. The browser print dialog saves it as PDF; screen chrome is hidden with print: utilities. */
export default function CloudReport() {
  const { id = '' } = useParams()
  const { data, error } = useCloudData(async () => (await cloudApi.report(id)) as unknown as Report, [id])
  if (error) return <ErrorNote text={error} />
  if (!data)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  const order = { critical: 0, high: 1, medium: 2, low: 3, informational: 4 }
  const findings = [...data.findings].sort((a, b) => order[a.severity] - order[b.severity])
  return (
    <div className="mx-auto max-w-4xl space-y-8 print:max-w-none print:text-black">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <ButtonLink variant="ghost" to={`/cloud/${id}/settings`}>
          {k.back}
        </ButtonLink>
        <Button variant="primary" icon={<Printer className="size-4" />} onClick={() => window.print()}>
          {k.print}
        </Button>
      </div>
      <header className="border-b border-line pb-4">
        <h1 className="text-2xl font-bold">{k.title}</h1>
        <div className="mt-2 text-sm text-muted print:text-black">
          {data.connection.label} · {k.account}: <Ltr>{data.connection.awsAccountId}</Ltr> · {k.regions}: <Ltr>{data.connection.regions.join(', ')}</Ltr>
        </div>
        <div className="text-xs text-subtle print:text-black">
          {k.generated}: {new Date(data.generatedAt).toLocaleString('ar')}
        </div>
      </header>
      {data.summary && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{k.summary}</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              <tr className="border-b border-line">
                <td className="py-1.5">{c.overview.securityScore}</td>
                <td className="py-1.5 font-semibold tabular-nums">{data.summary.securityScore ?? '—'}</td>
              </tr>
              {CATEGORIES.map((cat) => (
                <tr key={cat} className="border-b border-line">
                  <td className="py-1.5">{c.category[cat]}</td>
                  <td className="py-1.5 tabular-nums">{data.summary!.scores[cat].score ?? '—'}</td>
                </tr>
              ))}
              <tr className="border-b border-line">
                <td className="py-1.5">{c.overview.savings}</td>
                <td className="py-1.5 tabular-nums">{usd(data.summary.savings.monthlyUsd)}</td>
              </tr>
              <tr>
                <td className="py-1.5">{c.overview.openFindings}</td>
                <td className="py-1.5 tabular-nums">{data.summary.findings.total}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-2 text-xs text-subtle print:text-black">{c.overview.scoreMethodText}</p>
        </section>
      )}
      {data.wellArchitected && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{k.wa}</h2>
          <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {data.wellArchitected.pillars.map((p) => (
              <li key={p.pillar}>
                {c.pillar[p.pillar]}: <strong className="tabular-nums">{p.score.score ?? '—'}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.costs && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{k.costs}</h2>
          <p className="text-sm">
            {c.costs.last30}: {usd(data.costs.last30)} · {c.costs.mtd}: {usd(data.costs.monthToDate)}
          </p>
        </section>
      )}
      <section>
        <h2 className="mb-3 text-lg font-semibold">{`${k.findings} (${findings.length})`}</h2>
        <ol className="space-y-3 text-sm">
          {findings.map((f) => {
            const text = ruleText(f.rule_id)
            return (
              <li key={f.id} className="break-inside-avoid border-b border-line pb-3">
                <div className="font-semibold">
                  [{c.severity[f.severity]}] {text.title}
                </div>
                <div className="text-xs text-muted print:text-black">
                  {f.resource_uid.includes(':account:') ? c.findings.account : <Ltr>{f.resource_name ?? f.resource_uid}</Ltr>} {f.resource_type && `· ${typeLabel(f.resource_type)}`}
                </div>
                <div className="mt-1">{text.remediation}</div>
                {f.impact && <div className="mt-1 text-xs">{`${c.findings.impact}: ${usd(f.impact.currentMonthlyUsd - f.impact.proposedMonthlyUsd)} / ${c.findings.monthly}`}</div>}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
