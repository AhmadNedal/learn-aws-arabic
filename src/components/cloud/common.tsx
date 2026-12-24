/**
 * Shared building blocks for the Cloud Intelligence pages.
 */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, ChevronDown, ExternalLink } from 'lucide-react'
import type { Severity } from '@/cloud/model'
import { ruleById } from '@/cloud/rules/index'
import { Badge, Ltr, ProgressRing } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import type { FindingView } from '@/services/cloudApi'
import { t } from '@/localization'
import { iconForType, ruleText, scoreColor, typeLabel, usd } from './helpers'
import { cn } from '@/utils/cn'

const c = t.cloud

export function ResourceIcon({ type, size = 28 }: { type: string; size?: number }) {
  return <ServiceIcon serviceId={iconForType(type)} size={size} />
}

const sevTone: Record<Severity, 'danger' | 'warning' | 'aws' | 'accent' | 'neutral'> = { critical: 'danger', high: 'warning', medium: 'aws', low: 'accent', informational: 'neutral' }

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={sevTone[severity]}>{c.severity[severity]}</Badge>
}

export function ScoreRing({ score, size = 96, label }: { score: number | null; size?: number; label?: string }) {
  return (
    <ProgressRing value={score ?? 0} size={size} stroke={Math.max(6, size / 12)} color={scoreColor(score)}>
      <div className="text-center">
        <div className="text-2xl font-bold tabular-nums" style={{ fontSize: size / 3.6 }}>
          {score ?? '—'}
        </div>
        {label && <div className="text-[0.65rem] text-muted">{label}</div>}
      </div>
    </ProgressRing>
  )
}

export function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-danger/25 bg-danger/[0.06] px-4 py-3 text-sm text-danger" role="alert">
      <AlertTriangle className="size-4 shrink-0" />
      <span className="flex-1">{text}</span>
      {onRetry && (
        <button type="button" className="font-medium underline" onClick={onRetry}>
          {c.common.retry}
        </button>
      )}
    </div>
  )
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warning' }) {
  return <div className={cn('rounded-xl border px-4 py-3 text-sm leading-relaxed', tone === 'warning' ? 'border-warning/25 bg-warning/[0.06] text-warning' : 'border-accent/20 bg-accent-soft text-fg')}>{children}</div>
}

function EvidenceValue({ value }: { value: unknown }) {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return <Ltr className="font-mono text-xs break-all">{s.length > 300 ? `${s.slice(0, 300)}…` : s}</Ltr>
}

/** One finding with collapsible evidence, remediation and financial impact. */
export function FindingCard({ f, defaultOpen = false, showResource = true }: { f: FindingView; defaultOpen?: boolean; showResource?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const text = ruleText(f.rule_id)
  const rule = ruleById(f.rule_id)
  const saving = f.impact ? Math.max(0, f.impact.currentMonthlyUsd - f.impact.proposedMonthlyUsd) : 0
  const isAccount = f.resource_uid.includes(':account:')
  return (
    <div className="card overflow-hidden">
      <button type="button" className="flex w-full items-start gap-3 p-4 text-start" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <ResourceIcon type={f.resource_type ?? 'account'} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            <Badge>{c.category[f.category]}</Badge>
            {f.result === 'needs_review' && <Badge tone="accent">{c.result.needs_review}</Badge>}
            {f.state === 'resolved' && <Badge tone="success">{c.findings.resolved}</Badge>}
            {saving > 0 && <Badge tone="success">{`${usd(saving)} / ${c.findings.monthly}`}</Badge>}
          </div>
          <div className="mt-2 font-semibold">{text.title}</div>
          {showResource && (
            <div className="mt-1 truncate text-xs text-muted">
              {isAccount ? c.findings.account : <Ltr>{f.resource_name ?? f.resource_native_id ?? f.resource_uid}</Ltr>}
              {!isAccount && f.resource_type && <span> · {typeLabel(f.resource_type)}</span>}
              {f.resource_region && f.resource_region !== 'global' && (
                <span>
                  {' · '}
                  <Ltr>{f.resource_region}</Ltr>
                </span>
              )}
            </div>
          )}
        </div>
        <ChevronDown className={cn('mt-1 size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-line px-4 py-4 text-sm">
          {text.description && <p className="leading-relaxed text-muted">{text.description}</p>}
          <div>
            <div className="mb-2 text-xs font-semibold text-subtle">{c.findings.evidence}</div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-xs">
                <thead className="bg-tint/[0.03] text-subtle">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{c.findings.evidence}</th>
                    <th className="px-3 py-2 text-start font-medium">{c.findings.observed}</th>
                    <th className="px-3 py-2 text-start font-medium">{c.findings.expected}</th>
                  </tr>
                </thead>
                <tbody>
                  {f.evidence.map((e, i) => (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="px-3 py-2">
                        <Ltr className="font-mono">{e.path}</Ltr>
                      </td>
                      <td className="px-3 py-2">
                        <EvidenceValue value={e.value} />
                      </td>
                      <td className="px-3 py-2">{e.expected !== undefined ? <EvidenceValue value={e.expected} /> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {f.impact && (
            <div className="rounded-lg border border-success/20 bg-success/[0.05] p-3">
              <div className="mb-2 text-xs font-semibold text-success">{c.findings.impact}</div>
              <div className="flex flex-wrap gap-6">
                <div>
                  <div className="text-xs text-muted">{c.findings.current}</div>
                  <div className="font-semibold tabular-nums">{usd(f.impact.currentMonthlyUsd)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted">{c.findings.proposed}</div>
                  <div className="font-semibold tabular-nums">{usd(f.impact.proposedMonthlyUsd)}</div>
                </div>
              </div>
              <div className="mt-2 text-xs text-muted">
                {c.findings.methodology}: <Ltr>{f.impact.methodology}</Ltr>
              </div>
              {f.impact.assumptions.length > 0 && (
                <div className="mt-1 text-xs text-muted">
                  {c.findings.assumptions}: <Ltr>{f.impact.assumptions.join(' ')}</Ltr>
                </div>
              )}
              <div className="mt-1 text-xs text-subtle">
                <Ltr>{f.impact.priceSource}</Ltr>
              </div>
            </div>
          )}
          {text.remediation && (
            <div>
              <div className="mb-1 text-xs font-semibold text-subtle">{c.findings.remediation}</div>
              <p className="leading-relaxed">{text.remediation}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              {c.findings.firstDetected}: {new Date(f.first_detected_at).toLocaleDateString('ar')} · {c.confidence[f.confidence]}
            </span>
            {rule && (
              <a href={rule.docs} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                {c.findings.docs}
                <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          <p className="text-xs text-subtle">{c.findings.noAutoFix}</p>
        </div>
      )}
    </div>
  )
}

/** Minimal SVG bar chart for daily series. */
export function BarChart({ values, labels, height = 140, highlight }: { values: number[]; labels: string[]; height?: number; highlight?: Set<number> }) {
  const max = Math.max(1, ...values)
  const w = 100 / Math.max(1, values.length)
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img">
        {values.map((v, i) => {
          const h = (v / max) * (height - 6)
          return (
            <rect key={i} x={i * w + w * 0.15} y={height - h} width={w * 0.7} height={h} rx={0.6} fill={highlight?.has(i) ? '#ef4444' : '#7C8CFF'} opacity={0.85}>
              <title>{`${labels[i]}: $${v.toFixed(2)}`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[0.65rem] text-subtle">
        <span>{labels[0]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </div>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'success' | 'danger' }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className={cn('mt-1 text-xl font-bold tabular-nums', tone === 'success' && 'text-success', tone === 'danger' && 'text-danger')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-subtle">{hint}</div>}
    </div>
  )
}
