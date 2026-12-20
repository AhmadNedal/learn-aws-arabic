import { useRef, useState } from 'react'
import { FileCode2, FlaskConical, Loader2, ShieldCheck, Upload } from 'lucide-react'
import type { ArchitectureGraph } from '@/types'
import { importIac, ImportError, type IacSource, type ImportResult } from '@/services/iacImport'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { Badge } from '@/components/common/ui'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { templateById } from '@/data/templates'
import { templateToGraph } from '@/utils/graph'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

type Mode = 'auto' | IacSource

export function ImportModal({ open, onClose, onOpen }: { open: boolean; onClose: () => void; onOpen: (g: ArchitectureGraph, name: string) => void }) {
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<Mode>('auto')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const run = async (text = code, m = mode) => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await importIac(text, m === 'auto' ? undefined : m))
    } catch (e) {
      setError(t.tools.import.errors[e instanceof ImportError ? e.code : 'parse'])
    } finally {
      setBusy(false)
    }
  }

  const loadFile = async (f: File) => {
    const text = await f.text()
    setFileName(f.name.replace(/\.(tf|json|ya?ml|template|txt)$/i, ''))
    setCode(text)
    const m: Mode = /\.tf$/i.test(f.name) ? 'terraform' : /\.(json|ya?ml|template)$/i.test(f.name) ? 'cloudformation' : 'auto'
    setMode(m)
    void run(text, m)
  }

  const example = async () => {
    // مثال حقيقي: نصدّر قالباً جاهزاً من المنصة إلى Terraform ثم نستورده
    const { generateIac } = await import('@/services/iac')
    const tpl = templateById['three-tier']
    const text = generateIac(templateToGraph(tpl), tpl.name).terraform
    setCode(text)
    setMode('terraform')
    setFileName(tpl.name)
    void run(text, 'terraform')
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" title={t.tools.import.title} description={t.tools.import.subtitle}>
      <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-2" data-import>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.74rem] text-subtle">{t.tools.import.source}:</span>
            {(['auto', 'terraform', 'cloudformation'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={cn('rounded-lg border px-2 py-0.5 text-[0.74rem]', mode === m ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg')}
                data-import-mode={m}
              >
                {m === 'auto' ? t.tools.import.auto : m === 'terraform' ? 'Terraform' : 'CloudFormation'}
              </button>
            ))}
          </div>
          <textarea
            value={code}
            onChange={(e) => {
              setCode(e.target.value)
              setFileName(null)
            }}
            placeholder={t.tools.import.placeholder}
            dir="ltr"
            spellCheck={false}
            className="h-72 w-full resize-y rounded-xl border border-line bg-code p-3 font-mono text-[0.74rem] leading-relaxed text-code-fg outline-none focus:border-accent"
            aria-label={t.tools.import.placeholder}
            data-import-code
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => run()} disabled={busy || !code.trim()} icon={busy ? <Loader2 className="size-4 animate-spin" /> : <FileCode2 className="size-4" />} data-import-run>
              {busy ? t.tools.import.analyzing : t.tools.import.analyze}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} icon={<Upload className="size-4" />}>
              {t.tools.import.upload}
            </Button>
            <Button variant="ghost" size="sm" onClick={example} icon={<FlaskConical className="size-4" />} data-import-example>
              {t.tools.import.example}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".tf,.json,.yaml,.yml,.template,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void loadFile(f)
                e.target.value = ''
              }}
            />
          </div>
          <p className="flex items-start gap-1.5 text-[0.72rem] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" />
            {t.tools.import.safe}
          </p>
          {error && (
            <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-[0.8rem] text-danger-fg" role="alert" data-import-error>
              {error}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <h3 className="text-sm font-semibold">{t.tools.import.preview}</h3>
          <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-line bg-bg-2">{result && <ArchitecturePreview graph={result.graph} className="absolute inset-0 size-full p-4" />}</div>
          {result && (
            <div className="space-y-2.5" data-import-result={result.services}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">{result.source === 'terraform' ? 'Terraform' : 'CloudFormation'}</Badge>
                <span className="text-[0.8rem]">{t.tools.import.stats(result.resources, result.services)}</span>
              </div>
              <p className="text-[0.74rem] leading-relaxed text-muted">{t.tools.import.edgesNote}</p>
              {result.ignored.length > 0 && (
                <details className="text-[0.74rem]">
                  <summary className="cursor-pointer text-muted hover:text-fg">
                    {t.tools.import.ignoredTitle} ({result.ignored.reduce((s, x) => s + x.count, 0)})
                  </summary>
                  <p className="mt-1 text-subtle">{t.tools.import.ignoredHint}</p>
                  <div className="mt-1 flex flex-wrap gap-1" dir="ltr">
                    {result.ignored.map((x) => (
                      <code key={x.type} className="rounded bg-tint/[0.06] px-1.5 py-0.5 text-[0.68rem]">
                        {x.type} ×{x.count}
                      </code>
                    ))}
                  </div>
                </details>
              )}
              {result.unknown.length > 0 && (
                <details className="text-[0.74rem]" open>
                  <summary className="cursor-pointer text-warning-fg">
                    {t.tools.import.unknownTitle} ({result.unknown.length})
                  </summary>
                  <div className="mt-1 flex flex-wrap gap-1" dir="ltr">
                    {result.unknown.map((x) => (
                      <code key={x.type} className="rounded bg-warning/10 px-1.5 py-0.5 text-[0.68rem] text-warning-fg">
                        {x.type} ×{x.count}
                      </code>
                    ))}
                  </div>
                </details>
              )}
              <Button variant="primary" onClick={() => onOpen(result.graph, result.name || fileName || t.tools.import.defaultName)} data-import-open>
                {t.tools.import.open}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
