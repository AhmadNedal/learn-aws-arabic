import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, ExternalLink, Link2, ShieldCheck } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { encodeDesign, shareUrl } from '@/services/shareService'
import { cleanGraph } from '@/utils/graph'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { EmptyState, Spinner } from '@/components/common/ui'
import { t } from '@/localization'

const LONG_URL = 8000

export function ShareModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [copied, setCopied] = useState(false)
  const empty = useArchitectureStore((s) => !s.nodes.some((n) => n.type === 'service'))

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setUrl(null)
    setError(false)
    setCopied(false)
    const st = useArchitectureStore.getState()
    encodeDesign(st.name, cleanGraph({ nodes: st.nodes, edges: st.edges }))
      .then((token) => !cancelled && setUrl(shareUrl(token)))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [open])

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast(t.tools.share.copied)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      /* الحافظة غير متاحة: يمكن النسخ يدوياً من الحقل */
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t.tools.share.title} description={t.tools.share.subtitle} size="md">
      <div className="p-5 sm:p-6">
        {empty ? (
          <EmptyState icon={<Link2 className="size-5" />} title={t.tools.share.empty} />
        ) : error ? (
          <p className="text-sm text-danger">{t.tools.share.failed}</p>
        ) : !url ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted">
            <Spinner className="size-4" />
            {t.tools.share.generating}
          </div>
        ) : (
          <div className="space-y-4" data-share-modal>
            <div className="flex gap-2">
              <input
                readOnly
                value={url}
                dir="ltr"
                onFocus={(e) => e.currentTarget.select()}
                aria-label={t.tools.share.title}
                className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 font-mono text-[0.74rem] text-muted outline-none focus:border-accent"
                data-share-url
              />
              <Button variant="primary" onClick={copy} icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}>
                {copied ? t.tools.share.copied : t.tools.share.copy}
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[0.72rem] text-subtle">
              <span>{t.tools.share.length(url.length)}</span>
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                {t.tools.share.open}
                <ExternalLink className="size-3" />
              </a>
            </div>
            {url.length > LONG_URL && (
              <p className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning/[0.07] px-3 py-2 text-[0.74rem] text-warning-fg">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                {t.tools.share.long}
              </p>
            )}
            <p className="flex items-start gap-2 rounded-xl bg-tint/[0.03] px-3 py-2.5 text-[0.76rem] leading-relaxed text-muted">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
              {t.tools.share.privacy}
            </p>
          </div>
        )}
      </div>
    </Modal>
  )
}
