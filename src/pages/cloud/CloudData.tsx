import { Link } from 'react-router'
import { Ban, Database, Eye, KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import { Badge, Card, Ltr, PageHeader, Spinner } from '@/components/common/ui'
import { ErrorNote } from '@/components/cloud/common'
import { useCloudData } from '@/components/cloud/helpers'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'

const c = t.cloud
const d = c.dataPage

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className="text-aws">{icon}</span>
        {title}
      </h2>
      <div className="space-y-2 text-sm leading-relaxed text-muted">{children}</div>
    </Card>
  )
}

/** What Sahaba reads from a connected account, what it never reads, what it stores, and how to revoke it. */
export default function CloudData() {
  const { data, error, loading, reload } = useCloudData(() => cloudApi.permissions(), [])

  return (
    <div>
      <PageHeader eyebrow={<Badge tone="aws">{c.brand}</Badge>} title={d.title} subtitle={d.subtitle} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={<KeyRound className="size-4" />} title={d.accessTitle}>
          {d.access.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Section>
        <Section icon={<Database className="size-4" />} title={d.storeTitle}>
          {d.store.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Section>
        <Section icon={<ShieldCheck className="size-4" />} title={d.verifyTitle}>
          {d.verify.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Section>
        <Section icon={<Trash2 className="size-4" />} title={d.revokeTitle}>
          {d.revoke.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Section>
      </div>

      <h2 className="mt-8 mb-1 flex items-center gap-2 text-lg font-semibold">
        <Eye className="size-5 text-aws" />
        {d.readTitle}
      </h2>
      <p className="mb-4 text-sm text-muted">{d.readText}</p>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      )}
      {data && (
        <div className="space-y-4">
          {data.profiles.map((p) => (
            <Card key={p.profile} className="p-5">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{c.profiles[p.profile].name}</h3>
                {p.profile === 'basic' && <Badge>{c.profiles.basic.required}</Badge>}
                {p.profile !== 'basic' && <Badge tone="neutral">{d.optional}</Badge>}
              </div>
              <p className="mb-3 text-sm text-muted">{c.profiles[p.profile].text}</p>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {p.services.map((s) => (
                  <div key={s.service} className="rounded-lg border border-line p-2.5">
                    <p className="mb-1 text-xs font-medium">
                      <Ltr>{s.service}</Ltr>
                    </p>
                    <p className="flex flex-wrap gap-1">
                      {s.actions.map((a) => (
                        <Ltr key={a} className="rounded bg-card-2 px-1.5 py-0.5 font-mono text-[0.7rem] text-muted">
                          {a.split(':')[1]}
                        </Ltr>
                      ))}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          ))}

          <Card className="p-5">
            <h3 className="mb-1 flex items-center gap-2 font-semibold">
              <Ban className="size-4 text-danger" />
              {d.neverTitle}
            </h3>
            <p className="mb-3 text-sm text-muted">{d.neverText}</p>
            <p className="flex flex-wrap gap-1">
              {data.denied.map((a) => (
                <Ltr key={a} className="rounded bg-danger/10 px-1.5 py-0.5 font-mono text-[0.7rem] text-danger">
                  {a}
                </Ltr>
              ))}
            </p>
            <p className="mt-4 mb-2 text-sm text-muted">{d.workloadText}</p>
            <p className="flex flex-wrap gap-1">
              {data.deniedUnlessWorkload.map((a) => (
                <Ltr key={a} className="rounded bg-warning/10 px-1.5 py-0.5 font-mono text-[0.7rem] text-warning">
                  {a}
                </Ltr>
              ))}
            </p>
          </Card>
        </div>
      )}
      <p className="mt-8 text-center text-sm text-muted">
        {d.questions}{' '}
        <Link to="/cloud" className="text-accent">
          {d.back}
        </Link>
      </p>
    </div>
  )
}
