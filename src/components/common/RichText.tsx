import { Fragment, type ReactNode } from 'react'
import { cn } from '@/utils/cn'

/** نص بتنسيق بسيط: **عريض** و `كود` */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('**')) out.push(<strong key={m.index} className="font-semibold text-fg">{tok.slice(2, -2)}</strong>)
    else
      out.push(
        <code key={m.index} dir="ltr" className="rounded bg-tint/[0.07] px-1 py-0.5 font-mono text-[0.85em]">
          {tok.slice(1, -1)}
        </code>,
      )
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** يعرض رد المساعد: فقرات وقوائم نقطية ونص عريض، دون أي HTML خام */
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/)
  return (
    <div className={cn('space-y-2', className)}>
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter((l) => l.trim())
        const items = lines.filter((l) => /^\s*([-•*]|\d+[.)])\s+/.test(l))
        if (items.length && items.length === lines.length) {
          return (
            <ul key={i} className="list-disc space-y-1 ps-5">
              {items.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-•*]|\d+[.)])\s+/, ''))}</li>
              ))}
            </ul>
          )
        }
        // فقرة تبدأ بسطر ثم قائمة
        if (items.length && !/^\s*([-•*]|\d+[.)])\s+/.test(lines[0])) {
          const head = lines.filter((l) => !items.includes(l))
          return (
            <Fragment key={i}>
              <p>{inline(head.join(' '))}</p>
              <ul className="list-disc space-y-1 ps-5">
                {items.map((l, j) => (
                  <li key={j}>{inline(l.replace(/^\s*([-•*]|\d+[.)])\s+/, ''))}</li>
                ))}
              </ul>
            </Fragment>
          )
        }
        return <p key={i}>{inline(lines.join(' ').replace(/^#+\s*/, ''))}</p>
      })}
    </div>
  )
}
