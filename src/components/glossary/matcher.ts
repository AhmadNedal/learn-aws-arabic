import { glossary, glossaryById, type GlossaryTerm } from '@/data/glossary'

export interface Segment {
  text: string
  term?: GlossaryTerm
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const isAcronym = (s: string) => /^[A-Z0-9/-]{2,6}$/.test(s)

// كل صيغة تُطابق مع مصطلحها، والأطول أولاً حتى تُطابق «Spot Instances» قبل «Instances»
const forms = glossary.flatMap((t) => [t.term, ...(t.aliases ?? [])].map((f) => ({ f, id: t.id }))).sort((a, b) => b.f.length - a.f.length)
const byForm = new Map(forms.map((x) => [x.f.toLowerCase(), x]))
const pattern = new RegExp(`(?<![A-Za-z0-9])(${forms.map((x) => escape(x.f)).join('|')})(?![A-Za-z0-9])`, 'gi')

/** يقسم النص إلى أجزاء عادية وأجزاء مصطلحات (أول ظهور لكل مصطلح فقط) */
export function splitTerms(text: string, skip: Set<string> = new Set(), seen: Set<string> = new Set()): Segment[] {
  const out: Segment[] = []
  let last = 0
  pattern.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = pattern.exec(text))) {
    const hit = byForm.get(m[1].toLowerCase())
    if (!hit) continue
    // الاختصارات تُطابق بحالة الأحرف نفسها فقط (VPC وليس vpc)
    if (isAcronym(hit.f) && m[1] !== hit.f) continue
    if (skip.has(hit.id) || seen.has(hit.id)) continue
    seen.add(hit.id)
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ text: m[1], term: glossaryById[hit.id] })
    last = m.index + m[1].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
