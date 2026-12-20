import { useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, Landmark, Lightbulb, Wrench, XCircle } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { reviewWellArchitected, type WaCheckResult, type WaPillarResult } from '@/services/wellArchitected'
import { applyChanges, cleanGraph } from '@/utils/graph'
import { Modal } from '@/components/common/overlays'
import { EmptyState, ProgressRing } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const TARGETS = [1_000, 10_000, 50_000, 100_000]
const fmt = (n: number) => n.toLocaleString('en-US')
const tone = (s: number) =>
  s >= 80 ? { bar: 'bg-success', text: 'text-success-fg', hex: '#22C55E' } : s >= 50 ? { bar: 'bg-warning', text: 'text-warning-fg', hex: '#F59E0B' } : { bar: 'bg-danger', text: 'text-danger-fg', hex: '#F43F5E' }

function useApply() {
  const replaceGraph = useArchitectureStore((s) => s.replaceGraph)
  return (c: WaCheckResult) => {
    const st = useArchitectureStore.getState()
    replaceGraph(applyChanges({ nodes: st.nodes, edges: st.edges }, c.changes).graph)
    toast(t.tools.wa.applied)
  }
}

function CheckRow({ c, onApply }: { c: WaCheckResult; onApply: (c: WaCheckResult) => void }) {
  return (
    <li className="rounded-lg bg-tint/[0.03] px-3 py-2" data-wa-check={c.passed ? 'pass' : 'fail'}>
      <div className="flex items-start gap-2 text-[0.8rem]">
        {c.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
        <div className="min-w-0 flex-1">
          <div className="font-medium">{c.title}</div>
          {!c.passed && (
            <>
              <p className="mt-0.5 text-[0.74rem] leading-relaxed text-muted">{c.why}</p>
              <p className="mt-0.5 text-[0.74rem] leading-relaxed text-fg/85">{c.fix}</p>
              {c.nodes.length > 0 && (
                <p className="mt-0.5 text-[0.7rem] text-subtle">
                  {t.tools.wa.affected}: {c.nodes.map((n) => n.name).join('، ')}
                </p>
              )}
            </>
          )}
        </div>
        {!c.passed && c.changes.length > 0 && (
          <button type="button" onClick={() => onApply(c)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-aws-soft px-2 py-1 text-[0.7rem] font-medium text-aws hover:bg-aws/20" data-wa-apply>
            <Wrench className="size-3" />
            {t.tools.wa.apply}
          </button>
        )}
      </div>
    </li>
  )
}

function PillarCard({ p, onApply }: { p: WaPillarResult; onApply: (c: WaCheckResult) => void }) {
  const [open, setOpen] = useState(false)
  const name = t.tools.wa.pillars[p.pillar]
  const passed = p.checks.filter((c) => c.passed).length
  const tn = p.score === null ? null : tone(p.score)
  return (
    <section className="flex flex-col rounded-2xl border border-line bg-card p-4" data-wa-pillar={p.pillar} data-score={p.score ?? 'na'}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{name.ar}</h3>
          <div className="text-[0.7rem] text-subtle" dir="ltr">
            {name.en}
          </div>
        </div>
        <span className={cn('font-mono text-xl font-bold tabular-nums', tn?.text ?? 'text-subtle')}>{p.score ?? '—'}</span>
      </div>
      {p.score !== null ? (
        <>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-tint/[0.08]">
            <div className={cn('h-full rounded-full', tn!.bar)} style={{ width: `${Math.max(3, p.score)}%` }} />
          </div>
          <div className="mt-1 text-[0.7rem] text-muted">{t.tools.wa.practices(passed, p.checks.length)}</div>
          {p.top ? (
            <div className="mt-3 rounded-xl border border-warning/30 bg-warning/[0.06] p-2.5">
              <div className="flex items-center gap-1 text-[0.68rem] font-semibold text-warning-fg">
                <Lightbulb className="size-3.5" />
                {t.tools.wa.topFix}
              </div>
              <div className="mt-1 text-[0.82rem] font-medium">{p.top.title}</div>
              <p className="mt-0.5 text-[0.74rem] leading-relaxed text-muted">{p.top.fix}</p>
              {p.top.changes.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApply(p.top!)}
                  className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-aws-soft px-2 py-1 text-[0.7rem] font-medium text-aws hover:bg-aws/20"
                  data-wa-top-apply
                >
                  <Wrench className="size-3" />
                  {t.tools.wa.apply}
                </button>
              )}
            </div>
          ) : (
            <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-success/[0.08] p-2.5 text-[0.76rem] text-success-fg">
              <CheckCircle2 className="size-4" />
              {t.tools.wa.allGood}
            </div>
          )}
          <button type="button" onClick={() => setOpen(!open)} className="mt-3 flex items-center gap-1 self-start text-[0.72rem] text-muted hover:text-fg" aria-expanded={open}>
            <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
            {open ? t.tools.wa.hideDetails : t.tools.wa.details}
          </button>
          {open && (
            <ul className="mt-2 space-y-1.5">
              {p.checks.map((c) => (
                <CheckRow key={c.id} c={c} onApply={onApply} />
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="mt-3 text-[0.76rem] leading-relaxed text-muted">{t.tools.wa.notApplicable}</p>
      )}
    </section>
  )
}

export function WellArchitectedModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const [users, setUsers] = useState(10_000)
  const review = useMemo(() => (open ? reviewWellArchitected(cleanGraph({ nodes, edges }), users) : null), [open, nodes, edges, users])
  const apply = useApply()
  return (
    <Modal open={open} onClose={onClose} size="xl" title={t.tools.wa.title} description={t.tools.wa.subtitle}>
      {!review || review.empty ? (
        <EmptyState icon={<Landmark className="size-5" />} title={t.tools.wa.empty} className="m-6" />
      ) : (
        <div className="p-5 sm:p-6" data-wa-review>
          <div className="mb-5 flex flex-col items-center gap-5 sm:flex-row">
            <ProgressRing value={review.overall} size={96} stroke={8} color={tone(review.overall).hex}>
              <div className="text-center">
                <div className="text-2xl font-bold tabular-nums" data-wa-overall>
                  {review.overall}
                </div>
                <div className="text-[0.62rem] text-muted">{t.tools.wa.overall}</div>
              </div>
            </ProgressRing>
            <div className="flex-1">
              <div className="mb-1.5 text-[0.78rem] font-semibold text-subtle">{t.tools.wa.target}</div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t.tools.wa.target}>
                {TARGETS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    role="radio"
                    aria-checked={users === u}
                    onClick={() => setUsers(u)}
                    className={cn('rounded-lg border px-2.5 py-1 text-[0.76rem] transition-colors', users === u ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg')}
                    data-wa-users={u}
                  >
                    {t.tools.wa.usersValue(fmt(u))}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[0.7rem] text-muted">{t.tools.wa.targetHint}</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {review.pillars.map((p) => (
              <PillarCard key={p.pillar} p={p} onApply={apply} />
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
