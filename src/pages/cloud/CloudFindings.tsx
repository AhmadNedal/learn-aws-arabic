import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ChevronDown } from 'lucide-react'
import { CATEGORIES, SEVERITIES } from '@/cloud/model'
import { Badge, Spinner } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { ErrorNote, FindingCard, SeverityBadge } from '@/components/cloud/common'
import { ruleText, usd, useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type FindingView } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useWorkspace } from './workspaceContext'

const c = t.cloud

function Chips<T extends string>({ value, options, label, onChange }: { value: string; options: readonly T[]; label: (v: T) => string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" onClick={() => onChange('')} className={cn('rounded-lg border px-3 py-1 text-xs', !value ? 'border-aws/50 bg-aws-soft text-aws' : 'border-line text-muted')}>
        {c.findings.all}
      </button>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={cn('rounded-lg border px-3 py-1 text-xs', value === o ? 'border-aws/50 bg-aws-soft text-aws' : 'border-line text-muted')}
          aria-pressed={value === o}
        >
          {label(o)}
        </button>
      ))}
    </div>
  )
}

const PAGE = 20

/** Findings of one rule, collapsed by default when large, so a check with thousands of resources stays readable. */
function RuleGroup({ findings }: { findings: FindingView[] }) {
  const [open, setOpen] = useState(findings.length <= 3)
  const [shown, setShown] = useState(PAGE)
  const first = findings[0]
  const saving = findings.reduce((n, f) => n + (f.impact ? Math.max(0, f.impact.currentMonthlyUsd - f.impact.proposedMonthlyUsd) : 0), 0)
  if (findings.length === 1) return <FindingCard f={first} />
  return (
    <div className="rounded-2xl border border-line">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 p-4 text-start" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <SeverityBadge severity={first.severity} />
        <Badge>{c.category[first.category]}</Badge>
        <span className="font-semibold">{ruleText(first.rule_id).title}</span>
        <Badge tone="accent">{c.findings.count(findings.length)}</Badge>
        {saving > 0 && <Badge tone="success">{`${usd(saving)} / ${c.findings.monthly}`}</Badge>}
        <ChevronDown className={cn('ms-auto size-4 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-2 border-t border-line p-3">
          {findings.slice(0, shown).map((f) => (
            <FindingCard key={f.id} f={f} />
          ))}
          {shown < findings.length && (
            <div className="flex justify-center pt-1">
              <Button variant="secondary" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                {c.resources.more}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function CloudFindings() {
  const { connection, version } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const category = params.get('category') ?? ''
  const severity = params.get('severity') ?? ''
  const state = params.get('state') ?? 'open'
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }
  const { data, error, loading, reload } = useCloudData(
    () => cloudApi.findings(connection.id, { category: category || undefined, severity: severity || undefined, state }),
    [connection.id, category, severity, state, version],
  )

  const groups = useMemo(() => {
    const m = new Map<string, FindingView[]>()
    for (const f of data?.findings ?? []) m.set(f.rule_id, [...(m.get(f.rule_id) ?? []), f])
    return [...m.values()]
  }, [data])

  return (
    <div>
      <div className="mb-5 space-y-3">
        <Chips value={category} options={CATEGORIES} label={(x) => c.category[x]} onChange={(v) => set('category', v)} />
        <Chips value={severity} options={SEVERITIES} label={(x) => c.severity[x]} onChange={(v) => set('severity', v)} />
        <div className="flex gap-1.5">
          {(['open', 'resolved'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => set('state', s === 'open' ? '' : s)}
              className={cn('rounded-lg border px-3 py-1 text-xs', state === s ? 'border-accent/50 bg-accent-soft text-accent' : 'border-line text-muted')}
            >
              {c.findings[s]}
            </button>
          ))}
          {data && <span className="ms-2 self-center text-sm text-muted">{c.findings.count(data.findings.length)}</span>}
        </div>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      )}
      {data && data.findings.length === 0 && <p className="py-12 text-center text-muted">{c.findings.empty}</p>}
      <div className="space-y-3">
        {groups.map((g) => (
          <RuleGroup key={g[0].rule_id} findings={g} />
        ))}
      </div>
    </div>
  )
}
