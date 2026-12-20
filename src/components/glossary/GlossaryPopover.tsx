import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { create } from 'zustand'
import { BookA } from 'lucide-react'
import type { GlossaryTerm } from '@/data/glossary'
import { glossaryCategories } from '@/data/glossary'
import { t } from '@/localization'

interface TipState {
  term: GlossaryTerm | null
  anchor: HTMLElement | null
  pinned: boolean
  timer: number | undefined
  show: (term: GlossaryTerm, anchor: HTMLElement) => void
  toggle: (term: GlossaryTerm, anchor: HTMLElement) => void
  scheduleHide: () => void
  keep: () => void
  close: () => void
}

export const useGlossaryTip = create<TipState>((set, get) => ({
  term: null,
  anchor: null,
  pinned: false,
  timer: undefined,
  show: (term, anchor) => {
    window.clearTimeout(get().timer)
    if (get().pinned && get().anchor !== anchor) return
    set({ term, anchor })
  },
  toggle: (term, anchor) => {
    window.clearTimeout(get().timer)
    if (get().pinned && get().anchor === anchor) set({ term: null, anchor: null, pinned: false })
    else set({ term, anchor, pinned: true })
  },
  scheduleHide: () => {
    if (get().pinned) return
    window.clearTimeout(get().timer)
    set({ timer: window.setTimeout(() => set({ term: null, anchor: null }), 180) })
  },
  keep: () => window.clearTimeout(get().timer),
  close: () => set({ term: null, anchor: null, pinned: false }),
}))

/** بطاقة شرح المصطلح (واحدة للصفحة كلها) */
export function GlossaryPopover() {
  const { term, anchor, keep, scheduleHide, close, pinned } = useGlossaryTip()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!term || !anchor) return setPos(null)
    const place = () => {
      const r = anchor.getBoundingClientRect()
      const w = ref.current?.offsetWidth ?? 300
      const h = ref.current?.offsetHeight ?? 140
      const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))
      const below = r.bottom + 8 + h < window.innerHeight
      setPos({ top: below ? r.bottom + 8 : r.top - h - 8, left })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [term, anchor])

  // إغلاق البطاقة المثبتة عند الضغط خارجها
  useEffect(() => {
    if (!pinned) return
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [pinned, anchor, close])

  if (!term) return null
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      dir="rtl"
      onMouseEnter={keep}
      onMouseLeave={scheduleHide}
      className="fixed z-[95] w-[300px] max-w-[calc(100vw-1rem)] rounded-xl border border-line-strong bg-pop p-3.5 shadow-[var(--shadow-pop)]"
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
      data-glossary-tip={term.id}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold" dir="ltr">
          {term.term}
        </span>
        <span className="text-[0.7rem] text-subtle">{glossaryCategories[term.category]}</span>
      </div>
      <div className="text-[0.8rem] font-medium text-accent">{term.ar}</div>
      <p className="mt-1.5 text-[0.8rem] leading-relaxed text-body">{term.def}</p>
      <Link to={`/glossary#${term.id}`} onClick={close} className="mt-2 inline-flex items-center gap-1 text-[0.74rem] font-medium text-accent hover:underline">
        <BookA className="size-3.5" />
        {t.glossary.openInGlossary}
      </Link>
    </div>,
    document.body,
  )
}
