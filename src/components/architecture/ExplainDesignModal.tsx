import { useMemo } from 'react'
import { useReactFlow } from '@xyflow/react'
import { AlertTriangle, ArrowLeft, BookOpenText, Link2, Route } from 'lucide-react'
import type { ServiceNode } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { serviceById } from '@/data/awsServices'
import { getRelation } from '@/data/relations'
import { analyzeWithRules } from '@/services/architectureValidator'
import { Modal } from '@/components/common/overlays'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { EmptyState } from '@/components/common/ui'
import { cleanGraph, nodeDisplayName, serviceNodes } from '@/utils/graph'
import { t } from '@/localization'

/** شرح التصميم: ماذا تفعل كل خدمة وما العلاقة بين كل خدمتين متصلتين */
export function ExplainDesignModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const select = useArchitectureStore((s) => s.selectOnly)
  const { fitView } = useReactFlow()

  const data = useMemo(() => {
    if (!open) return null
    const g = cleanGraph({ nodes, edges })
    const services = serviceNodes(g)
    const byId = new Map(services.map((n) => [n.id, n]))
    // ترتيب الخدمات حسب مسار الطلب: نبدأ من الخدمات التي لا يدخل إليها شيء
    const incoming = (id: string) => g.edges.filter((e) => e.target === id && byId.has(e.source)).length
    const order: ServiceNode[] = []
    const seen = new Set<string>()
    const queue = services.filter((n) => incoming(n.id) === 0).map((n) => n.id)
    while (queue.length) {
      const id = queue.shift()!
      if (seen.has(id) || !byId.has(id)) continue
      seen.add(id)
      order.push(byId.get(id)!)
      for (const e of g.edges.filter((x) => x.source === id)) queue.push(e.target)
    }
    for (const n of services) if (!seen.has(n.id)) order.push(n)

    const relations = g.edges
      .map((e) => {
        const a = byId.get(e.source)
        const b = byId.get(e.target)
        if (!a || !b) return null
        return { id: e.id, a, b, label: e.data?.label, rel: getRelation(a.data.serviceId, b.data.serviceId, nodeDisplayName(a), nodeDisplayName(b)) }
      })
      .filter(Boolean) as { id: string; a: ServiceNode; b: ServiceNode; label?: string; rel: ReturnType<typeof getRelation> }[]
    relations.sort((x, y) => order.indexOf(x.a) - order.indexOf(y.a))

    const flow = services.length > 1 ? analyzeWithRules(g).dataFlow : []
    const degree = (id: string) => g.edges.filter((e) => e.source === id || e.target === id).length
    return { order, relations, flow, degree }
  }, [open, nodes, edges])

  const focus = (id: string) => {
    select(id)
    onClose()
    window.setTimeout(() => {
      const n = useArchitectureStore.getState().nodes.find((x) => x.id === id)
      if (n) fitView({ nodes: [n], padding: 2, duration: 400, maxZoom: 1.1 })
    }, 150)
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" title={<span className="flex items-center gap-2"><BookOpenText className="size-5 text-accent" />{t.builder.explainTitle}</span>} description={t.builder.explainSubtitle}>
      {!data || data.order.length === 0 ? (
        <div className="p-6">
          <EmptyState icon={<BookOpenText className="size-5" />} title={t.builder.explainEmpty} />
        </div>
      ) : (
        <div className="grid gap-6 p-6 lg:grid-cols-2">
          <section>
            <h3 className="mb-3 flex items-center gap-2 font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-aws-soft text-xs text-aws">1</span>
              {t.builder.explainServices}
            </h3>
            <ol className="space-y-2">
              {data.order.map((n, i) => {
                const s = serviceById[n.data.serviceId]
                return (
                  <li key={n.id}>
                    <button onClick={() => focus(n.id)} className="flex w-full items-start gap-3 rounded-xl border border-line bg-card p-3 text-start transition-colors hover:border-line-strong">
                      <span className="mt-1 w-5 shrink-0 text-xs text-subtle tabular-nums">{i + 1}.</span>
                      <ServiceIcon serviceId={n.data.serviceId} size={34} />
                      <span className="min-w-0 flex-1">
                        <bdi className="block text-sm font-semibold">{nodeDisplayName(n)}</bdi>
                        <span className="mt-0.5 block text-[0.8rem] leading-relaxed text-muted">{s?.description}</span>
                        <span className="mt-1 block text-[0.75rem] text-accent">
                          {data.degree(n.id) === 0 ? t.builder.explainUnconnected : s?.role}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </section>

          <div className="space-y-6">
            <section>
              <h3 className="mb-3 flex items-center gap-2 font-semibold">
                <span className="flex size-6 items-center justify-center rounded-full bg-aws-soft text-xs text-aws">2</span>
                {t.builder.explainRelations}
              </h3>
              {data.relations.length === 0 ? (
                <p className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong p-4 text-sm text-muted">
                  <Link2 className="size-4" />
                  {t.builder.explainNoRelations}
                </p>
              ) : (
                <ul className="space-y-2">
                  {data.relations.map(({ id, a, b, label, rel }) => (
                    <li key={id} className="rounded-xl border border-line bg-card p-3.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <ServiceIcon serviceId={a.data.serviceId} size={22} />
                        <bdi className="font-medium">{nodeDisplayName(a)}</bdi>
                        <ArrowLeft className="size-4 text-accent" />
                        <ServiceIcon serviceId={b.data.serviceId} size={22} />
                        <bdi className="font-medium">{nodeDisplayName(b)}</bdi>
                      </div>
                      {(label || rel.known) && <div className="mt-1.5 inline-block rounded-full bg-accent-soft px-2.5 py-0.5 text-[0.72rem] text-accent">{label || rel.label}</div>}
                      <p className="mt-1.5 text-[0.8rem] leading-relaxed text-muted">{rel.text}</p>
                      {rel.warning && (
                        <p className="mt-2 flex items-start gap-1.5 text-[0.76rem] leading-relaxed text-warning">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          {rel.warning}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {data.flow.length > 0 && (
              <section>
                <h3 className="mb-3 flex items-center gap-2 font-semibold">
                  <span className="flex size-6 items-center justify-center rounded-full bg-aws-soft text-xs text-aws">3</span>
                  <Route className="size-4 text-muted" />
                  {t.builder.explainFlow}
                </h3>
                <ol className="space-y-1.5 border-s-2 border-accent/30 ps-4">
                  {data.flow.map((step, i) => (
                    <li key={i} className="text-[0.8rem] leading-relaxed text-fg/90">
                      {step}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
