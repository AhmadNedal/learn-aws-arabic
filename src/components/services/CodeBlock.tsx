import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { t } from '@/localization'

export function CodeBlock({ title, language, code }: { title: string; language: string; code: string }) {
  const [copied, setCopied] = useState(false)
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
    <div className="overflow-hidden rounded-2xl border border-line bg-code">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-sm font-medium">{title}</span>
        <div className="flex items-center gap-3">
          <span dir="ltr" className="font-mono text-[0.7rem] text-subtle uppercase">
            {language}
          </span>
          <button onClick={copy} className="flex items-center gap-1 text-xs text-muted hover:text-fg" aria-label={t.common.copy}>
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            {copied ? t.common.copied : t.common.copy}
          </button>
        </div>
      </div>
      <pre dir="ltr" className="overflow-x-auto p-4 text-left text-[0.8rem] leading-relaxed text-code-fg">
        <code>{code}</code>
      </pre>
    </div>
  )
}
