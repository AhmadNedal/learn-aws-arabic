import { useMemo, type ReactNode } from 'react'
import type { GlossaryTerm } from '@/data/glossary'
import { useGlossaryTip } from './GlossaryPopover'
import { splitTerms } from './matcher'

/** مصطلح ملوّن يعرض شرحه عند المرور أو التركيز أو اللمس */
export function TermMark({ term, children }: { term: GlossaryTerm; children: React.ReactNode }) {
  const show = useGlossaryTip((s) => s.show)
  const hide = useGlossaryTip((s) => s.scheduleHide)
  const toggle = useGlossaryTip((s) => s.toggle)
  return (
    <span
      role="button"
      tabIndex={0}
      className="glossary-term"
      aria-label={`${term.term}: ${term.ar}`}
      data-term={term.id}
      onMouseEnter={(e) => show(term, e.currentTarget)}
      onMouseLeave={hide}
      onFocus={(e) => show(term, e.currentTarget)}
      onBlur={hide}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        toggle(term, e.currentTarget)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') useGlossaryTip.getState().close()
      }}
    >
      {children}
    </span>
  )
}

/**
 * يلوّن المصطلحات الإنجليزية الموجودة في القاموس داخل النص.
 * كل مصطلح يُلوَّن في أول ظهور له فقط حتى لا يزدحم النص.
 */
export function GlossaryText({ text, skip, seen }: { text: string; skip?: string[]; seen?: Set<string> }) {
  const parts = useMemo(() => splitTerms(text, new Set(skip), seen), [text, skip, seen])
  return (
    <>
      {parts.map((p, i) =>
        p.term ? (
          <TermMark key={i} term={p.term}>
            {p.text}
          </TermMark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

/**
 * يُنشئ دالة تلوين تُستدعى أثناء رسم الصفحة بالترتيب، فيُلوَّن كل مصطلح مرة واحدة في الصفحة كلها.
 * تُنشأ من جديد في كل رسم حتى تبقى النتيجة ثابتة.
 */
export function createHighlighter(skip: string[] = []) {
  const seen = new Set<string>()
  const skipSet = new Set(skip)
  return (text: string): ReactNode =>
    splitTerms(text, skipSet, seen).map((p, i) =>
      p.term ? (
        <TermMark key={i} term={p.term}>
          {p.text}
        </TermMark>
      ) : (
        p.text
      ),
    )
}
