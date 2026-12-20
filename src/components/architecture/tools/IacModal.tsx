import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Copy, Download, FileArchive, FileCode2, Info } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { generateIac } from '@/services/iac'
import { slugProject } from '@/services/iac/common'
import { buildProject, projectZip } from '@/services/iac/project'
import type { ArchitectureGraph } from '@/types'
import { cleanGraph } from '@/utils/graph'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { EmptyState } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export type IacFormat = 'terraform' | 'cloudformation'

function download(name: string, data: string | Blob) {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: 'text/plain;charset=utf-8' }) : data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** تنزيل المشروع الكامل: Terraform + كود الدوال + README */
export function downloadProject(graph: ArchitectureGraph, name: string) {
  const bundle = buildProject(cleanGraph(graph), name)
  download(`${bundle.folder}.zip`, projectZip(bundle))
  toast(t.tools.iac.projectDownloaded)
}

export function IacModal({ open, onClose, format, onFormat }: { open: boolean; onClose: () => void; format: IacFormat; onFormat: (f: IacFormat) => void }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const name = useArchitectureStore((s) => s.name)
  const [copied, setCopied] = useState(false)

  const res = useMemo(() => (open ? generateIac(cleanGraph({ nodes, edges }), name) : null), [open, nodes, edges, name])
  const fns = useMemo(() => nodes.filter((n) => n.type === 'service' && n.data.serviceId === 'lambda').length, [nodes])
  const code = res ? res[format] : ''
  const file = format === 'terraform' ? 'main.tf' : `${slugProject(name)}.yaml`
  const empty = !res || res.total === 0

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* الحافظة غير متاحة */
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t.tools.iac.title} description={t.tools.iac.subtitle} size="xl">
      <div className="p-5 sm:p-6">
        {empty ? (
          <EmptyState icon={<FileCode2 className="size-5" />} title={t.tools.iac.empty} />
        ) : (
          <div className="space-y-4" data-iac-modal>
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-xl border border-line bg-bg p-1" role="tablist">
                {(['terraform', 'cloudformation'] as IacFormat[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={format === k}
                    onClick={() => onFormat(k)}
                    className={cn('rounded-lg px-3.5 py-1.5 text-[0.82rem] transition-colors', format === k ? 'bg-accent text-[#0b0f1f] font-semibold' : 'text-muted hover:text-fg')}
                  >
                    {t.tools.iac[k]}
                  </button>
                ))}
              </div>
              <span className="text-[0.76rem] text-muted">{t.tools.iac.covered(res.covered[format], res.total)}</span>
              <div className="ms-auto flex gap-2">
                <Button size="sm" variant="secondary" onClick={copy} icon={copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}>
                  {copied ? t.common.copied : t.common.copy}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    download(file, code)
                    toast(t.tools.iac.downloaded)
                  }}
                  icon={<Download className="size-4" />}
                >
                  {t.tools.iac.download}
                </Button>
              </div>
            </div>

            {format === 'terraform' && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-accent/30 bg-accent-soft p-3.5" data-project-card>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/15">
                  <FileArchive className="size-5 text-accent" />
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="text-[0.84rem] font-semibold">{t.tools.iac.projectTitle}</h4>
                  <p className="mt-0.5 text-[0.74rem] leading-relaxed text-muted">{t.tools.iac.projectText(fns)}</p>
                </div>
                <Button size="sm" variant="accent" onClick={() => downloadProject({ nodes, edges }, name)} icon={<FileArchive className="size-4" />} data-project-download>
                  {t.tools.iac.projectDownload}
                </Button>
              </div>
            )}

            <p className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning/[0.07] px-3 py-2 text-[0.76rem] leading-relaxed text-warning-fg">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t.tools.iac.warning}
            </p>

            <div className="overflow-hidden rounded-2xl border border-line bg-code">
              <div className="flex items-center justify-between border-b border-line px-4 py-2 text-[0.74rem]">
                <span dir="ltr" className="font-mono text-muted">
                  {file}
                </span>
                <span className="text-subtle">{t.tools.iac.lines(code.split('\n').length)}</span>
              </div>
              <pre dir="ltr" className="max-h-[46vh] overflow-auto p-4 text-left text-[0.76rem] leading-relaxed text-code-fg" data-iac-code>
                <code>{code}</code>
              </pre>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <section className="rounded-xl bg-tint/[0.03] p-3">
                <h4 className="mb-1.5 text-[0.78rem] font-semibold">{t.tools.iac.howToRun}</h4>
                <ol className="list-decimal space-y-1 ps-5 text-[0.74rem] leading-relaxed text-muted">
                  {(format === 'terraform' ? t.tools.iac.tfSteps : t.tools.iac.cfnSteps).map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </section>
              {res.notes[format].length > 0 && (
                <section className="rounded-xl bg-tint/[0.03] p-3">
                  <h4 className="mb-1.5 flex items-center gap-1.5 text-[0.78rem] font-semibold">
                    <Info className="size-3.5 text-accent" />
                    {t.tools.iac.notes}
                  </h4>
                  <ul className="list-disc space-y-1 ps-5 text-[0.74rem] leading-relaxed text-muted">
                    {res.notes[format].map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
