import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export interface TourStep {
  /** قيمة data-tour للعنصر المطلوب إبرازه؛ بدونها تظهر البطاقة في وسط الشاشة */
  target?: string
  title: string
  text: string
}

interface TourState {
  id: string | null
  steps: TourStep[]
  index: number
  start: (id: string, steps: TourStep[]) => void
  go: (index: number) => void
  end: () => void
}

const doneKey = (id: string) => `sahaba:tour:${id}`

export const useTour = create<TourState>((set, get) => ({
  id: null,
  steps: [],
  index: 0,
  start: (id, steps) => set({ id, steps, index: 0 }),
  go: (index) => set({ index: Math.max(0, Math.min(get().steps.length - 1, index)) }),
  end: () => {
    const id = get().id
    if (id) markTourDone(id)
    set({ id: null, steps: [], index: 0 })
  },
}))

export function tourDone(id: string): boolean {
  try {
    return window.localStorage.getItem(doneKey(id)) === 'done'
  } catch {
    return true
  }
}

export function markTourDone(id: string) {
  try {
    window.localStorage.setItem(doneKey(id), 'done')
  } catch {
    /* التخزين غير متاح */
  }
}

type Rect = { top: number; left: number; width: number; height: number }
const PAD = 8
const CARD_W = 340

function visibleRect(el: Element | null): Rect | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > window.innerHeight) return null
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 }
}

/** يحسب موضع البطاقة بجانب العنصر حيث توجد مساحة كافية */
function cardPosition(rect: Rect | null, cardH: number): { top: number; left: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(CARD_W, vw - 24)
  const center = { top: Math.max(12, vh / 2 - cardH / 2), left: vw / 2 - w / 2 }
  if (!rect) return center
  const clampLeft = (x: number) => Math.min(vw - w - 12, Math.max(12, x))
  const clampTop = (y: number) => Math.min(vh - cardH - 12, Math.max(12, y))
  // عنصر كبير (مثل مساحة التصميم): البطاقة داخله في الأسفل
  if (rect.width > vw * 0.45 && rect.height > vh * 0.45) return { top: clampTop(rect.top + rect.height - cardH - 24), left: clampLeft(rect.left + rect.width / 2 - w / 2) }
  if (rect.top + rect.height + cardH + 12 < vh) return { top: rect.top + rect.height + 12, left: clampLeft(rect.left + rect.width / 2 - w / 2) }
  if (rect.left - w - 12 > 0) return { top: clampTop(rect.top), left: rect.left - w - 12 }
  if (rect.left + rect.width + w + 12 < vw) return { top: clampTop(rect.top), left: rect.left + rect.width + 12 }
  return { top: clampTop(rect.top - cardH - 12), left: clampLeft(rect.left + rect.width / 2 - w / 2) }
}

/** طبقة الجولة: تبرز العنصر الحالي وتعرض بطاقة الشرح بجانبه */
export function TourOverlay() {
  const { id, steps, index, go, end } = useTour()
  const step = steps[index]
  const cardRef = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  const measure = useCallback(() => {
    if (!step) return
    const r = step.target ? visibleRect(document.querySelector(`[data-tour="${step.target}"]`)) : null
    setRect(r)
    setPos(cardPosition(r, cardRef.current?.offsetHeight ?? 200))
  }, [step])

  useLayoutEffect(() => {
    measure()
  }, [measure, index])

  useEffect(() => {
    if (!id) return
    window.addEventListener('resize', measure)
    const h = window.setInterval(measure, 400) // العناصر قد تتحرك (لوحات تُفتح أو تُغلق)
    cardRef.current?.focus()
    return () => {
      window.removeEventListener('resize', measure)
      window.clearInterval(h)
    }
  }, [id, measure])

  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') end()
      // الاتجاه من اليمين لليسار: السهم الأيسر للتالي
      else if (e.key === 'ArrowLeft' || e.key === 'Enter') {
        if (index === steps.length - 1) end()
        else go(index + 1)
      } else if (e.key === 'ArrowRight') go(index - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [id, index, steps.length, go, end])

  if (!id || !step) return null
  const last = index === steps.length - 1

  return createPortal(
    <div className="fixed inset-0 z-[88]" data-tour-open={id}>
      {/* حاجب للنقر حتى لا يتغير شيء أثناء الجولة */}
      <div className="absolute inset-0" onClick={() => {}} />
      {rect ? (
        <div
          className="pointer-events-none absolute rounded-2xl ring-2 ring-aws transition-all duration-300 ease-out"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height, boxShadow: '0 0 0 9999px rgb(3 5 11 / 0.62)' }}
        />
      ) : (
        <div className="absolute inset-0 bg-[#03050b]/60" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        tabIndex={-1}
        dir="rtl"
        className="absolute rounded-2xl border border-line-strong bg-pop p-5 shadow-[var(--shadow-pop)] outline-none transition-[top,left] duration-300 ease-out"
        style={{ width: Math.min(CARD_W, window.innerWidth - 24), top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
        data-tour-card={index}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[0.72rem] font-medium text-aws">{t.tour.step(index + 1, steps.length)}</span>
          <button type="button" onClick={end} aria-label={t.tour.skip} className="rounded-lg p-1 text-subtle hover:bg-tint/[0.06] hover:text-fg">
            <X className="size-4" />
          </button>
        </div>
        <h2 id="tour-title" className="text-[1.02rem] font-semibold">
          {step.title}
        </h2>
        <p className="mt-1.5 text-[0.86rem] leading-relaxed text-body">{step.text}</p>
        <div className="mt-4 flex items-center gap-2">
          <div className="flex flex-1 gap-1" aria-hidden>
            {steps.map((_, i) => (
              <span key={i} className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-5 bg-aws' : 'w-1.5 bg-tint/20')} />
            ))}
          </div>
          {index > 0 && (
            <Button size="sm" variant="ghost" icon={<ChevronRight className="size-4" />} onClick={() => go(index - 1)}>
              {t.tour.prev}
            </Button>
          )}
          <Button size="sm" variant="primary" iconEnd={last ? undefined : <ChevronLeft className="size-4" />} onClick={() => (last ? end() : go(index + 1))} data-tour-next>
            {last ? t.tour.finish : index === 0 ? t.tour.start : t.tour.next}
          </Button>
        </div>
        {index === 0 && (
          <button type="button" onClick={end} className="mt-3 text-[0.76rem] text-subtle hover:text-fg" data-tour-skip>
            {t.tour.skip}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}
