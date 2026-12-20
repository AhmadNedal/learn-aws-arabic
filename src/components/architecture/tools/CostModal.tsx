import { useMemo, useState } from 'react'
import { ChevronDown, ExternalLink, Info, Lightbulb } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { estimateCost, formatUsd, PROFILES, type UsageProfile } from '@/services/costEstimator'
import { cleanGraph } from '@/utils/graph'
import { Modal } from '@/components/common/overlays'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { EmptyState } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const KEY = 'sahaba:costProfile'

export function readCostProfile(): UsageProfile {
  try {
    const v = window.localStorage.getItem(KEY)
    if (v === 'small' || v === 'medium' || v === 'large') return v
  } catch {
    /* التخزين غير متاح */
  }
  return 'small'
}

export function useCostEstimate(profile: UsageProfile) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  // الحساب سريع جداً (جداول أسعار ثابتة)، فلا بأس بإعادته مع كل تغيير
  return useMemo(() => estimateCost(cleanGraph({ nodes, edges }), profile), [nodes, edges, profile])
}

export function CostModal({ open, onClose, profile, onProfile }: { open: boolean; onClose: () => void; profile: UsageProfile; onProfile: (p: UsageProfile) => void }) {
  const est = useCostEstimate(profile)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const p = PROFILES[profile]
  const paid = est.lines.filter((l) => l.kind === 'paid')
  const other = est.lines.filter((l) => l.kind !== 'paid')
  const max = Math.max(1, ...paid.map((l) => l.monthly))

  const setProfile = (v: UsageProfile) => {
    onProfile(v)
    try {
      window.localStorage.setItem(KEY, v)
    } catch {
      /* التخزين غير متاح */
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t.tools.cost.title} description={t.tools.cost.subtitle} size="lg">
      <div className="p-5 sm:p-6">
        {est.lines.length === 0 ? (
          <EmptyState icon={<Info className="size-5" />} title={t.tools.cost.empty} />
        ) : (
          <div className="space-y-5" data-cost-modal>
            {/* حجم الاستخدام والمجموع */}
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <div>
                <div className="mb-1.5 text-[0.74rem] font-semibold text-subtle">{t.tools.cost.profile}</div>
                <div className="inline-flex rounded-xl border border-line bg-bg p-1" role="radiogroup" aria-label={t.tools.cost.profile}>
                  {(Object.keys(PROFILES) as UsageProfile[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={profile === k}
                      onClick={() => setProfile(k)}
                      className={cn('rounded-lg px-3.5 py-1.5 text-[0.8rem] transition-colors', profile === k ? 'bg-aws text-[#151005] font-semibold' : 'text-muted hover:text-fg')}
                    >
                      {t.tools.cost.profiles[k]}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[0.72rem] text-muted">{t.tools.cost.profileHint[profile]}</p>
              </div>
              <div className="rounded-2xl border border-aws/30 bg-aws-soft px-5 py-3 text-center sm:text-start">
                <div className="text-[0.72rem] text-aws-fg">{t.tools.cost.total}</div>
                <div className="flex items-baseline justify-center gap-1.5 sm:justify-start" data-cost-total>
                  <span className="font-mono text-2xl font-bold text-fg" dir="ltr">
                    {formatUsd(est.total)}
                  </span>
                  <span className="text-sm text-muted">{t.tools.cost.monthly}</span>
                </div>
                <div className="text-[0.7rem] text-muted">{t.tools.cost.yearly(formatUsd(est.total * 12))}</div>
              </div>
            </div>

            <div className="rounded-xl bg-tint/[0.03] px-3 py-2 text-[0.72rem] text-muted">
              <span className="font-semibold text-subtle">{t.tools.cost.assumptions}: </span>
              {[t.tools.cost.assumptionRequests(p.requestsM), t.tools.cost.assumptionStorage(p.storageGb), t.tools.cost.assumptionTransfer(p.transferGb), t.tools.cost.assumptionUsers(p.mau)].join(' · ')}
            </div>

            {/* التفاصيل */}
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t.tools.cost.breakdown}</h3>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                {[...paid, ...other].map((l) => {
                  const pct = est.total > 0 ? Math.round((l.monthly / est.total) * 100) : 0
                  const isOpen = openRow === l.nodeId
                  return (
                    <li key={l.nodeId}>
                      <button type="button" onClick={() => setOpenRow(isOpen ? null : l.nodeId)} className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-tint/[0.02]" aria-expanded={isOpen}>
                        <ServiceIcon serviceId={l.serviceId} size={28} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[0.82rem] font-medium">{l.name}</span>
                            {l.kind === 'free' && <span className="rounded bg-success/15 px-1.5 text-[0.62rem] text-success">{t.tools.cost.free}</span>}
                            {l.kind === 'external' && <span className="rounded bg-[#0EA5E9]/15 px-1.5 text-[0.62rem] text-sky-fg">{t.tools.cost.external}</span>}
                          </div>
                          {l.kind === 'paid' && (
                            <div className="mt-1 flex items-center gap-2">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-tint/[0.06]">
                                <div
                                  className="h-full rounded-full bg-aws"
                                  style={{
                                    width: `${Math.max(2, (l.monthly / max) * 100)}%`,
                                  }}
                                />
                              </div>
                              <span className="w-20 shrink-0 text-[0.66rem] text-subtle">{t.tools.cost.share(pct)}</span>
                            </div>
                          )}
                        </div>
                        <span className="w-20 shrink-0 text-end font-mono text-[0.85rem] font-semibold" dir="ltr">
                          {formatUsd(l.monthly)}
                        </span>
                        <ChevronDown className={cn('size-4 shrink-0 text-subtle transition-transform', isOpen && 'rotate-180')} />
                      </button>
                      {isOpen && (
                        <div className="bg-tint/[0.04] px-4 py-2.5 ps-14">
                          <div className="mb-1 text-[0.68rem] font-semibold text-subtle">{t.tools.cost.howCalculated}</div>
                          <ul className="list-disc space-y-0.5 ps-4 text-[0.74rem] leading-relaxed text-muted">
                            {l.details.map((d) => (
                              <li key={d}>{d}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            {est.tips.length > 0 && (
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                  <Lightbulb className="size-4 text-aws" />
                  {t.tools.cost.tips}
                </h3>
                <ul className="space-y-1.5">
                  {est.tips.map((tip) => (
                    <li key={tip} className="rounded-lg bg-tint/[0.03] px-3 py-2 text-[0.78rem] leading-relaxed text-body">
                      {tip}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="flex flex-col gap-2 rounded-xl border border-warning/25 bg-warning/[0.07] px-3 py-2.5 text-[0.74rem] leading-relaxed text-warning-fg sm:flex-row sm:items-center">
              <Info className="size-4 shrink-0" />
              <span className="flex-1">{t.tools.cost.disclaimer}</span>
              <a href="https://calculator.aws/" target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 font-medium text-aws hover:underline">
                {t.tools.cost.calculator}
                <ExternalLink className="size-3" />
              </a>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
