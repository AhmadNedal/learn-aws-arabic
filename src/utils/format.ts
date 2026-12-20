import { t } from '@/localization'

export function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts)
  const m = Math.floor(diff / 60000)
  if (m < 1) return t.common.justNow
  if (m < 60) return t.common.minutesAgo(m)
  const h = Math.floor(m / 60)
  if (h < 24) return t.common.hoursAgo(h)
  const d = Math.floor(h / 24)
  return t.common.daysAgo(d)
}

export function dateKey(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

/** يطبّع النص العربي للبحث: يزيل التشكيل ويوحّد الألف والياء والتاء المربوطة */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim()
}

export function matches(query: string, ...fields: (string | undefined)[]): boolean {
  const q = normalize(query)
  if (!q) return true
  const hay = normalize(fields.filter(Boolean).join(' '))
  return q.split(/\s+/).every((part) => hay.includes(part))
}

export function slugFile(name: string): string {
  return (
    name
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'architecture'
  )
}
