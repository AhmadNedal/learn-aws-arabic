/**
 * وسوم <head> لمحركات البحث والمشاركة: تُكتب في HTML وقت البناء، وتُحدَّث في المتصفح عند التنقل.
 */
import type { SeoMeta } from './meta'
import { SITE_NAME, absolute } from './site'

interface Tag {
  kind: 'meta' | 'link'
  /** مفتاح التعريف: name أو property أو rel */
  key: 'name' | 'property' | 'rel'
  id: string
  value: string
}

export function headTags(m: SeoMeta): Tag[] {
  const url = absolute(m.path)
  const image = absolute(m.image)
  const tags: Tag[] = [
    { kind: 'meta', key: 'name', id: 'description', value: m.description },
    { kind: 'meta', key: 'name', id: 'robots', value: m.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large' },
    { kind: 'meta', key: 'property', id: 'og:type', value: m.type },
    { kind: 'meta', key: 'property', id: 'og:site_name', value: SITE_NAME },
    { kind: 'meta', key: 'property', id: 'og:locale', value: 'ar_AR' },
    { kind: 'meta', key: 'property', id: 'og:title', value: m.title },
    { kind: 'meta', key: 'property', id: 'og:description', value: m.description },
    { kind: 'meta', key: 'property', id: 'og:image', value: image },
    { kind: 'meta', key: 'property', id: 'og:image:width', value: '1200' },
    { kind: 'meta', key: 'property', id: 'og:image:height', value: '630' },
    { kind: 'meta', key: 'property', id: 'og:image:type', value: 'image/png' },
    { kind: 'meta', key: 'property', id: 'og:image:alt', value: m.heading },
    { kind: 'meta', key: 'name', id: 'twitter:card', value: 'summary_large_image' },
    { kind: 'meta', key: 'name', id: 'twitter:title', value: m.title },
    { kind: 'meta', key: 'name', id: 'twitter:description', value: m.description },
    { kind: 'meta', key: 'name', id: 'twitter:image', value: image },
    { kind: 'meta', key: 'name', id: 'twitter:image:alt', value: m.heading },
  ]
  // الصفحات غير المفهرسة بلا رابط أساسي حتى لا تتعارض الإشارتان
  if (!m.noindex) tags.splice(2, 0, { kind: 'link', key: 'rel', id: 'canonical', value: url }, { kind: 'meta', key: 'property', id: 'og:url', value: url })
  return tags
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** JSON داخل <script> بشكل آمن */
export const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')

/** نص HTML للوسوم (لسكربت البناء) */
export function headHtml(m: SeoMeta): string {
  const tags = headTags(m).map((t) => (t.kind === 'link' ? `<link ${t.key}="${t.id}" href="${esc(t.value)}" />` : `<meta ${t.key}="${t.id}" content="${esc(t.value)}" />`))
  const ld = m.jsonLd.map((x) => `<script type="application/ld+json" data-seo>${jsonForScript(x)}</script>`)
  return [`<title>${esc(m.title)}</title>`, ...tags, ...ld].join('\n    ')
}

/** يحدّث الوسوم في الصفحة الحالية (للتنقل داخل التطبيق) */
export function applyHead(m: SeoMeta) {
  document.title = m.title
  for (const t of headTags(m)) {
    const sel = t.kind === 'link' ? `link[rel="${t.id}"]` : `meta[${t.key}="${t.id}"]`
    let el = document.head.querySelector(sel)
    if (!el) {
      el = document.createElement(t.kind)
      el.setAttribute(t.key, t.id)
      document.head.appendChild(el)
    }
    el.setAttribute(t.kind === 'link' ? 'href' : 'content', t.value)
  }
  if (m.noindex) document.head.querySelector('link[rel="canonical"]')?.remove()
  for (const s of document.head.querySelectorAll('script[data-seo]')) s.remove()
  for (const x of m.jsonLd) {
    const s = document.createElement('script')
    s.type = 'application/ld+json'
    s.dataset.seo = ''
    s.textContent = JSON.stringify(x)
    document.head.appendChild(s)
  }
}
