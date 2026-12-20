/**
 * صور ستوري (1080×1920) لتحدّي اليوم، مرسومة على canvas في المتصفح:
 * - صورة السؤال: السؤال وخياراته بدون الجواب، للنشر كستوري يومي
 * - صورة النتيجة: إنك حليت تحدّي اليوم وسلسلة أيامك، بدون ما تكشف الجواب
 */
import type { DailyChallenge } from '@/data/daily'
import { t } from '@/localization'

const W = 1080
const H = 1920
const PAD = 90
const FONT = "'IBM Plex Sans Arabic', system-ui, sans-serif"
const C = { bg: '#080b14', bg2: '#101522', line: 'rgba(255,255,255,0.10)', fg: '#f3f5fb', muted: '#9aa3b8', aws: '#ff9900', accent: '#7c8cff', success: '#22c55e' }
export const SITE_HOST = 'aws.ahmadnedal.me'

const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > width) {
        lines.push(line)
        line = word
      } else line = next
    }
    if (line) lines.push(line)
  }
  return lines
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function background(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(8,11,20,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  glow(W - 80, 120, 760, 'rgba(255,153,0,0.20)')
  glow(60, H - 200, 900, 'rgba(124,140,255,0.20)')
  ctx.fillStyle = 'rgba(255,255,255,0.05)'
  for (let y = 27; y < H; y += 54) for (let x = 27; x < W; x += 54) ctx.fillRect(x, y, 2.5, 2.5)
}

async function header(ctx: CanvasRenderingContext2D, d: DailyChallenge, dateLabel: string) {
  const logo = await loadImage('/favicon.svg')
  const size = 104
  if (logo) ctx.drawImage(logo, W - PAD - size, 110, size, size)
  ctx.direction = 'rtl'
  ctx.textAlign = 'right'
  ctx.fillStyle = C.fg
  ctx.font = font(58, 700)
  ctx.fillText('سحابة', W - PAD - size - 28, 165)
  ctx.fillStyle = C.muted
  ctx.font = font(30, 400)
  ctx.fillText('تعلّم AWS بالعربي', W - PAD - size - 28, 208)

  // شارة رقم التحدّي
  ctx.font = font(38, 700)
  const label = t.daily.number(d.number)
  const lw = ctx.measureText(label).width + 64
  roundRect(ctx, W - PAD - lw, 300, lw, 80, 40)
  ctx.fillStyle = 'rgba(255,153,0,0.16)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,153,0,0.45)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = C.aws
  ctx.fillText(label, W - PAD - 32, 354)
  ctx.fillStyle = C.muted
  ctx.font = font(32, 500)
  ctx.fillText(dateLabel, W - PAD - lw - 30, 352)
}

function footer(ctx: CanvasRenderingContext2D, cta: string) {
  ctx.direction = 'rtl'
  ctx.textAlign = 'center'
  ctx.fillStyle = C.fg
  ctx.font = font(40, 600)
  ctx.fillText(cta, W / 2, 1650)
  const url = `${SITE_HOST}/daily`
  ctx.font = font(46, 700)
  ctx.direction = 'ltr'
  const uw = ctx.measureText(url).width + 96
  roundRect(ctx, (W - uw) / 2, 1690, uw, 104, 52)
  ctx.fillStyle = C.aws
  ctx.fill()
  ctx.fillStyle = '#111827'
  ctx.fillText(url, W / 2, 1758)
  ctx.direction = 'rtl'
}

/** يرسم السؤال والخيارات ويصغّر الخط لحد ما يوسعوا بالمساحة */
function questionBlock(ctx: CanvasRenderingContext2D, d: DailyChallenge, top: number, bottom: number) {
  const width = W - PAD * 2
  for (const scale of [1, 0.93, 0.86, 0.8, 0.74, 0.68, 0.62]) {
    const qSize = Math.round(52 * scale)
    const oSize = Math.round(38 * scale)
    const chipSize = Math.round(30 * scale)
    ctx.font = font(qSize, 600)
    const qLines = wrap(ctx, d.question.question, width)
    ctx.font = font(oSize, 500)
    const opts = d.order.map((oi) => wrap(ctx, d.question.options[oi], width - 150))
    const optH = opts.map((l) => Math.max(1, l.length) * oSize * 1.55 + 52 * scale)
    const total = chipSize * 2.2 + qLines.length * qSize * 1.6 + 44 * scale + optH.reduce((s, h) => s + h + 22 * scale, 0) + (d.question.answers.length > 1 ? 40 * scale : 0)
    if (total > bottom - top && scale > 0.62) continue

    // نوسّط الكتلة بالمساحة المتاحة حتى ما يضل فراغ كبير تحت الأسئلة القصيرة
    let y = top + Math.max(0, (bottom - top - total) / 2)
    ctx.direction = 'rtl'
    ctx.textAlign = 'right'
    const domain = d.exam.domains.find((x) => x.id === d.question.domain)
    ctx.font = font(chipSize, 600)
    ctx.fillStyle = C.accent
    ctx.fillText(`${d.exam.code}${domain ? ` · ${domain.name}` : ''}`, W - PAD, y + chipSize)
    y += chipSize * 2.2
    ctx.font = font(qSize, 600)
    ctx.fillStyle = C.fg
    for (const line of qLines) {
      y += qSize * 1.6
      ctx.fillText(line, W - PAD, y - qSize * 0.45)
    }
    y += 44 * scale
    if (d.question.answers.length > 1) {
      ctx.font = font(Math.round(30 * scale), 600)
      ctx.fillStyle = C.aws
      ctx.fillText(`اختر ${d.question.answers.length === 2 ? 'إجابتين' : `${d.question.answers.length} إجابات`}`, W - PAD, y)
      y += 40 * scale
    }
    opts.forEach((lines, i) => {
      const h = optH[i]
      roundRect(ctx, PAD, y, width, h, 30 * scale)
      ctx.fillStyle = 'rgba(255,255,255,0.045)'
      ctx.fill()
      ctx.strokeStyle = C.line
      ctx.lineWidth = 2
      ctx.stroke()
      // رقم الخيار
      const r = 30 * scale
      const cx = W - PAD - 30 * scale - r
      const cy = y + 26 * scale + oSize * 0.78
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255,255,255,0.28)'
      ctx.stroke()
      ctx.fillStyle = C.muted
      ctx.font = font(Math.round(30 * scale), 700)
      ctx.textAlign = 'center'
      ctx.fillText(String(i + 1), cx, cy + 11 * scale)
      ctx.textAlign = 'right'
      ctx.fillStyle = C.fg
      ctx.font = font(oSize, 500)
      lines.forEach((line, li) => ctx.fillText(line, W - PAD - 110 * scale, y + 26 * scale + oSize * 1.1 + li * oSize * 1.55))
      y += h + 22 * scale
    })
    return
  }
}

async function canvasFor(): Promise<[HTMLCanvasElement, CanvasRenderingContext2D]> {
  await Promise.all([600, 500, 700, 400].map((w) => document.fonts.load(font(40, w), 'سحابة AWS')))
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  return [canvas, ctx]
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'))

export async function questionStory(d: DailyChallenge, dateLabel: string): Promise<Blob> {
  const [canvas, ctx] = await canvasFor()
  background(ctx)
  await header(ctx, d, dateLabel)
  questionBlock(ctx, d, 450, 1560)
  footer(ctx, 'قدّك؟ جاوب وشوف الشرح على')
  return toBlob(canvas)
}

export async function resultStory(d: DailyChallenge, dateLabel: string, r: { correct: boolean; streak: number }): Promise<Blob> {
  const [canvas, ctx] = await canvasFor()
  background(ctx)
  await header(ctx, d, dateLabel)
  ctx.direction = 'rtl'
  ctx.textAlign = 'center'

  // دائرة الإنجاز
  const cx = W / 2
  const cy = 700
  const ring = ctx.createLinearGradient(cx - 200, cy - 200, cx + 200, cy + 200)
  ring.addColorStop(0, r.correct ? C.success : C.accent)
  ring.addColorStop(1, C.aws)
  ctx.beginPath()
  ctx.arc(cx, cy, 190, 0, Math.PI * 2)
  ctx.fillStyle = r.correct ? 'rgba(34,197,94,0.12)' : 'rgba(124,140,255,0.12)'
  ctx.fill()
  ctx.lineWidth = 14
  ctx.strokeStyle = ring
  ctx.stroke()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 26
  ctx.strokeStyle = r.correct ? C.success : C.accent
  ctx.beginPath()
  if (r.correct) {
    ctx.moveTo(cx - 85, cy + 5)
    ctx.lineTo(cx - 20, cy + 70)
    ctx.lineTo(cx + 95, cy - 60)
  } else {
    // كتاب مفتوح: تعلّمت معلومة جديدة
    ctx.moveTo(cx, cy - 55)
    ctx.quadraticCurveTo(cx - 60, cy - 85, cx - 110, cy - 60)
    ctx.lineTo(cx - 110, cy + 70)
    ctx.quadraticCurveTo(cx - 60, cy + 45, cx, cy + 75)
    ctx.quadraticCurveTo(cx + 60, cy + 45, cx + 110, cy + 70)
    ctx.lineTo(cx + 110, cy - 60)
    ctx.quadraticCurveTo(cx + 60, cy - 85, cx, cy - 55)
    ctx.lineTo(cx, cy + 75)
  }
  ctx.stroke()

  ctx.fillStyle = C.fg
  ctx.font = font(76, 700)
  ctx.fillText('حلّيت تحدّي اليوم', cx, 1010)
  ctx.fillStyle = r.correct ? C.success : C.muted
  ctx.font = font(42, 500)
  ctx.fillText(r.correct ? 'وجاوبت صح' : 'وتعلّمت معلومة جديدة', cx, 1085)

  if (r.streak > 0) {
    roundRect(ctx, cx - 300, 1150, 600, 150, 40)
    ctx.fillStyle = 'rgba(255,153,0,0.12)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,153,0,0.4)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = C.aws
    ctx.font = font(64, 700)
    ctx.fillText(r.streak === 1 ? 'أول يوم بالسلسلة' : r.streak === 2 ? 'يومين ورا بعض' : `${r.streak} أيام ورا بعض`, cx, 1250)
  }

  // موضوع السؤال بدون الجواب
  ctx.font = font(34, 500)
  ctx.fillStyle = C.muted
  const lines = wrap(ctx, d.question.question, W - PAD * 2 - 60)
  const shown = lines.slice(0, 3)
  if (lines.length > 3) shown[2] = `${shown[2]}…`
  shown.forEach((l, i) => ctx.fillText(l, cx, 1400 + i * 54))

  footer(ctx, 'قدّك؟ جرّب سؤال اليوم على')
  return toBlob(canvas)
}

/** مشاركة الصورة إذا الجهاز بيدعم، وإلا تنزيلها */
export async function shareImage(blob: Blob, fileName: string, text: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], fileName, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text })
      return 'shared'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return 'downloaded'
}
