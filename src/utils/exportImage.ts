import { getViewportForBounds, type Rect } from '@xyflow/react'
import { toPng } from 'html-to-image'
import { slugFile } from './format'

/** يصدّر التصميم الحالي كصورة PNG */
export async function exportCanvasPng(b: Rect, name: string) {
  const el = document.querySelector<HTMLElement>('.react-flow__viewport')
  if (!el || b.width === 0) throw new Error('empty')
  const width = Math.min(3200, Math.max(1280, Math.round(b.width * 1.25 + 240)))
  const height = Math.min(2400, Math.max(720, Math.round(b.height * 1.25 + 240)))
  const vp = getViewportForBounds(b, width, height, 0.3, 2, 0.08)
  const dataUrl = await toPng(el, {
    backgroundColor: '#080B14',
    width,
    height,
    pixelRatio: 2,
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
    filter: (node) => !(node instanceof HTMLElement && node.classList?.contains('react-flow__resize-control')),
  })
  const a = document.createElement('a')
  a.download = `${slugFile(name)}.png`
  a.href = dataUrl
  a.click()
}
