import { Info } from 'lucide-react'
import { Badge, Card, EmptyState, Ltr, SectionTitle, Spinner } from '@/components/common/ui'
import { ErrorNote, Notice, ScoreRing, SeverityBadge } from '@/components/cloud/common'
import { ruleText, typeLabel, useCloudData } from '@/components/cloud/helpers'
import type { Severity } from '@/cloud/model'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const s = c.assessment

export default function CloudAssessment() {
  const { connection, version } = useWorkspace()
  const { data, error, loading, reload } = useCloudData(async () => {
    const [wa, dr] = await Promise.all([cloudApi.wa(connection.id), cloudApi.dr(connection.id)])
    return { wa: wa.wa?.data ?? null, dr: dr.dr?.data ?? null }
  }, [connection.id, version])

  if (error) return <ErrorNote text={error} onRetry={reload} />
  if (loading && !data)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  if (!data?.wa) return <EmptyState icon={<Info className="size-5" />} title={s.noData} />
  const { wa, dr } = data

  return (
    <div className="space-y-10">
      <section>
        <SectionTitle>{s.waTitle}</SectionTitle>
        <p className="-mt-2 mb-4 text-sm text-muted">{s.waSubtitle}</p>
        <div className="mb-4 flex items-center gap-4">
          <ScoreRing score={wa.overall} size={88} label={s.overall} />
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {wa.pillars.map((p) => (
            <Card key={p.pillar} className="p-4">
              <div className="flex items-center gap-3">
                <ScoreRing score={p.score.score} size={56} />
                <div>
                  <div className="font-semibold">{c.pillar[p.pillar]}</div>
                  <div className="text-xs text-muted">{c.overview.evaluated(p.score.evaluated)}</div>
                </div>
              </div>
              <div className="mt-4 text-xs font-semibold text-subtle">{s.topRisks}</div>
              {p.topRisks.length === 0 ? (
                <p className="mt-1 text-sm text-muted">{s.noRisks}</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {p.topRisks.map((r) => (
                    <li key={r.ruleId} className="flex items-start gap-2 text-sm">
                      <SeverityBadge severity={r.severity as Severity} />
                      <span className="flex-1">{ruleText(r.ruleId).title}</span>
                      <span className="text-xs text-muted tabular-nums">×{r.failed}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      </section>

      {dr && (
        <section className="space-y-4">
          <div>
            <SectionTitle>{s.drTitle}</SectionTitle>
            <p className="-mt-2 text-sm text-muted">{s.drSubtitle}</p>
          </div>
          <Card className="p-4">
            <div className="text-xs text-muted">{s.readiness}</div>
            <div className="mt-1 font-semibold">{s.readinessLevel[dr.regionReadiness]}</div>
          </Card>
          <div>
            <div className="mb-2 text-sm font-semibold">{s.azFailure}</div>
            {dr.azScenarios.length === 0 ? (
              <p className="text-sm text-muted">{s.noAzRisk}</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {dr.azScenarios.map((sc) => (
                  <Card key={`${sc.region}${sc.availabilityZone}`} className="p-4">
                    <div className="font-medium">
                      <Ltr>{s.azImpact(sc.availabilityZone, sc.impacted.length)}</Ltr>
                    </div>
                    <ul className="mt-2 space-y-1 text-sm">
                      {sc.impacted.slice(0, 12).map((x) => (
                        <li key={x.uid} className="flex flex-wrap items-center gap-2">
                          <Ltr className="font-mono text-xs">{x.name}</Ltr>
                          <span className="text-xs text-muted">
                            {typeLabel(x.type)} · {(s.reason as Record<string, string>)[x.reason] ?? x.reason}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ))}
              </div>
            )}
          </div>
          {dr.dataStores.length > 0 && (
            <div>
              <div className="mb-2 text-sm font-semibold">{s.dataStores}</div>
              <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line text-xs text-subtle">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">{c.resources.name}</th>
                      <th className="px-4 py-2 text-start font-medium">{s.deletion}</th>
                      <th className="px-4 py-2 text-start font-medium">{s.regionFailure}</th>
                      <th className="px-4 py-2 text-start font-medium">{s.deletionProtection}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dr.dataStores.map((d) => (
                      <tr key={d.uid} className="border-b border-line last:border-0">
                        <td className="px-4 py-2">
                          <Ltr>{d.name}</Ltr>
                          <div className="text-xs text-muted">{typeLabel(d.type)}</div>
                        </td>
                        <td className="px-4 py-2">
                          {d.accidentalDeletion.map((b) => (
                            <Badge key={b} tone={b === 'none' ? 'danger' : 'success'} className="me-1">
                              {s.basis[b]}
                            </Badge>
                          ))}
                        </td>
                        <td className="px-4 py-2">
                          {d.regionFailure.map((b) => (
                            <Badge key={b} tone={b === 'none' ? 'warning' : 'success'} className="me-1">
                              {s.basis[b]}
                            </Badge>
                          ))}
                        </td>
                        <td className="px-4 py-2">{d.deletionProtection === null ? '—' : <Badge tone={d.deletionProtection ? 'success' : 'warning'}>{d.deletionProtection ? '✓' : '✗'}</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <Notice>{s.recoveryNote}</Notice>
        </section>
      )}
    </div>
  )
}
