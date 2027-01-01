/**
 * Renders a branded 1200x630 share image (Open Graph) for every public page at build time.
 * Text is drawn with the site's own font (IBM Plex Sans Arabic) through resvg, so no browser is needed.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { Resvg } from '@resvg/resvg-js'

const W = 1200
const H = 630
const PAD = 80
const AR = 'Sahaba Arabic'
const LA = 'Sahaba Latin'
const RIGHT = W - PAD

/** Builds a minimal 'name' table that gives a font a new family name (Windows Unicode records only). */
function nameTable(family, style) {
  const names = [
    [1, family],
    [2, style],
    [4, `${family} ${style}`],
    [6, `${family.replace(/\s+/g, '')}-${style}`],
  ]
  const strings = names.map(([, s]) => Buffer.from(s, 'utf16le').swap16())
  const head = Buffer.alloc(6 + names.length * 12)
  head.writeUInt16BE(0, 0)
  head.writeUInt16BE(names.length, 2)
  head.writeUInt16BE(head.length, 4)
  let offset = 0
  names.forEach(([id], i) => {
    const o = 6 + i * 12
    head.writeUInt16BE(3, o)
    head.writeUInt16BE(1, o + 2)
    head.writeUInt16BE(0x409, o + 4)
    head.writeUInt16BE(id, o + 6)
    head.writeUInt16BE(strings[i].length, o + 8)
    head.writeUInt16BE(offset, o + 10)
    offset += strings[i].length
  })
  return Buffer.concat([head, ...strings])
}

/**
 * Converts a WOFF 1.0 font to a plain sfnt and renames its family. Fontsource ships the Arabic and Latin
 * subsets under one family name, and resvg picks a single face per family, so each subset gets its own name.
 */
export function woffToSfnt(woff, family, style) {
  if (woff.readUInt32BE(0) !== 0x774f4646) throw new Error('Not a WOFF 1.0 font')
  const flavor = woff.readUInt32BE(4)
  const count = woff.readUInt16BE(12)
  const tables = []
  for (let i = 0; i < count; i++) {
    const o = 44 + i * 20
    const tag = woff.toString('latin1', o, o + 4)
    const offset = woff.readUInt32BE(o + 4)
    const compLength = woff.readUInt32BE(o + 8)
    const origLength = woff.readUInt32BE(o + 12)
    const raw = woff.subarray(offset, offset + compLength)
    const data = tag === 'name' && family ? nameTable(family, style) : compLength < origLength ? inflateSync(raw) : raw
    tables.push({ tag, checksum: woff.readUInt32BE(o + 16), data })
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1))
  let pow = 1
  while (pow * 2 <= count) pow *= 2
  const dir = Buffer.alloc(12 + count * 16)
  dir.writeUInt32BE(flavor, 0)
  dir.writeUInt16BE(count, 4)
  dir.writeUInt16BE(pow * 16, 6)
  dir.writeUInt16BE(Math.log2(pow), 8)
  dir.writeUInt16BE(count * 16 - pow * 16, 10)
  const chunks = [dir]
  let offset = dir.length
  tables.forEach((t, i) => {
    const o = 12 + i * 16
    dir.write(t.tag, o, 'latin1')
    dir.writeUInt32BE(t.checksum, o + 4)
    dir.writeUInt32BE(offset, o + 8)
    dir.writeUInt32BE(t.data.length, o + 12)
    const pad = (4 - (t.data.length % 4)) % 4
    chunks.push(t.data, Buffer.alloc(pad))
    offset += t.data.length + pad
  })
  return Buffer.concat(chunks)
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// Arabic letters; Arabic punctuation (، ؛ ؟) is neutral like Latin punctuation so it follows the bidi rules
const ARABIC = /(?![\u060C\u061B\u061F])[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/
const ARABIC_PUNCT = /^[\u060C\u061B\u061F]+$/
const LATIN = /[A-Za-z0-9\u00C0-\u024F]/
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

/**
 * Splits one line of right-to-left text into script segments in logical order, with the gap before each.
 * resvg's own bidi and font fallback are unreliable for mixed Arabic and Latin text (some mixes drop the
 * whole text element), so every segment is drawn as its own single-script element and placed manually.
 * Kinds: 'ar' Arabic letters, 'lt' a left-to-right Latin run (words, digits and the punctuation between them),
 * 'nt' neutral punctuation outside Latin runs, drawn right to left with mirrored brackets.
 */
export function segments(text) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const out = []
  words.forEach((word, wi) => {
    let i = 0
    const chars = [...word]
    while (i < chars.length) {
      const ch = chars[i]
      let kind
      let j = i + 1
      if (ARABIC.test(ch)) {
        kind = 'ar'
        while (j < chars.length && ARABIC.test(chars[j])) j++
      } else if (LATIN.test(ch)) {
        kind = 'lt'
        // Extend over punctuation only while another Latin character follows
        let k = j
        while (k < chars.length && !ARABIC.test(chars[k])) {
          if (LATIN.test(chars[k])) j = k + 1
          k++
        }
      } else {
        kind = 'nt'
        while (j < chars.length && !ARABIC.test(chars[j]) && !LATIN.test(chars[j])) j++
      }
      const piece = chars.slice(i, j).join('')
      const prev = out[out.length - 1]
      const gap = i === 0 && wi > 0
      // Consecutive words of the same script stay one element so the font spaces them naturally
      if (prev && gap && prev.kind === kind && kind !== 'nt') prev.text += ` ${piece}`
      else out.push({ kind, text: piece, gap })
      i = j
    }
  })
  // A Latin phrase of several words reads left to right as one run
  return out
}

export function createOgRenderer({ fontDir, iconDir }) {
  const work = mkdtempSync(join(tmpdir(), 'sahaba-og-'))
  const fontFiles = []
  for (const [subset, family] of [
    ['arabic', AR],
    ['latin', LA],
  ])
    for (const [weight, style] of [
      ['400', 'Regular'],
      ['700', 'Bold'],
    ]) {
      const file = join(work, `${subset}-${weight}.ttf`)
      writeFileSync(file, woffToSfnt(readFileSync(join(fontDir, `ibm-plex-sans-arabic-${subset}-${weight}-normal.woff`)), family, style))
      fontFiles.push(file)
    }
  const font = { fontFiles, loadSystemFonts: false, defaultFontFamily: AR }
  const iconCache = new Map()
  const icon = (id) => {
    if (!iconCache.has(id)) iconCache.set(id, `data:image/svg+xml;base64,${readFileSync(join(iconDir, `${id}.svg`)).toString('base64')}`)
    return iconCache.get(id)
  }

  const inked = (text, size, weight, family) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 3}" height="200"><text x="100" y="150" font-family="${family}" font-size="${size}" font-weight="${weight}">${esc(text)}</text></svg>`
    const box = new Resvg(svg, { font }).getBBox()
    if (!box) throw new Error(`Cannot measure share-image text: ${text}`)
    return box.width
  }
  const measured = new Map()
  /**
   * Advance width of a single-script string. Ink boxes skip side bearings, so the text is measured between two
   * marks of the same face and the marks alone are subtracted; the Arabic comma never joins neighbouring letters.
   */
  const measure = (text, size, weight, family) => {
    const key = `${family}|${size}|${weight}|${text}`
    if (!measured.has(key)) {
      const mark = family === AR ? '\u060C' : 'I'
      measured.set(key, inked(`${mark}${text}${mark}`, size, weight, family) - inked(`${mark}${mark}`, size, weight, family))
    }
    return measured.get(key)
  }
  const space = (size, weight) => measure(' ', size, weight, AR)

  /** Lays out one right-to-left line ending at x = right; returns its width and SVG. */
  function line(text, size, weight, fill, right = RIGHT) {
    let x = right
    let svg = ''
    for (const seg of segments(text)) {
      if (seg.gap) x -= space(size, weight)
      const family = seg.kind === 'ar' || ARABIC_PUNCT.test(seg.text) ? AR : LA
      const shown =
        seg.kind === 'nt'
          ? [...seg.text]
              .reverse()
              .map((c) => MIRROR[c] ?? c)
              .join('')
          : seg.text
      const w = measure(shown, size, weight, family)
      const dir = seg.kind === 'ar' ? ' direction="rtl"' : ''
      const anchorX = seg.kind === 'ar' ? x : x - w
      const anchor = seg.kind === 'ar' ? ' text-anchor="end"' : ''
      svg += `<text x="${anchorX.toFixed(1)}"${dir}${anchor} font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(shown)}</text>`
      x -= w
    }
    return { width: right - x, svg }
  }
  const textEl = (text, size, weight, fill, right) => line(text, size, weight, fill, right).svg
  const width = (text, size, weight) => line(text, size, weight, '#000').width

  /** Greedy word wrap using real glyph widths; the last allowed line ends with an ellipsis when text overflows. */
  function wrap(text, size, weight, maxWidth, maxLines) {
    // Words inside parentheses stay on one line so a bracket never ends up alone
    const words = []
    for (const w of text.replace(/\s+/g, ' ').trim().split(' ')) {
      const open = words.length && (words[words.length - 1].match(/\(/g)?.length ?? 0) > (words[words.length - 1].match(/\)/g)?.length ?? 0)
      if (open) words[words.length - 1] += ` ${w}`
      else words.push(w)
    }
    const lines = []
    let i = 0
    while (i < words.length && lines.length < maxLines) {
      let line = words[i++]
      while (i < words.length && width(`${line} ${words[i]}`, size, weight) <= maxWidth) line += ` ${words[i++]}`
      lines.push(line)
    }
    if (i < words.length) {
      let last = lines[lines.length - 1]
      while (last.includes(' ') && width(`${last}…`, size, weight) > maxWidth) last = last.slice(0, last.lastIndexOf(' '))
      lines[lines.length - 1] = `${last.replace(/[،,.؛:\s]+$/, '')}…`
    }
    return { lines, overflow: i < words.length }
  }

  /** @param {{ title: string, description: string, kicker: string, icons: string[], brand: string, tag: string, domain: string }} card */
  function render(card) {
    const textWidth = W - PAD * 2
    // Largest title size that fits in two lines, then three lines at a smaller size
    let title
    let size = 68
    for (const [s, n] of [
      [68, 2],
      [58, 2],
      [50, 3],
    ]) {
      const r = wrap(card.title, s, 700, textWidth, n)
      title = r
      size = s
      if (!r.overflow) break
    }
    const lineH = Math.round(size * 1.3)
    const chipY = 160
    const titleTop = chipY + 46 + 26 + Math.round(size * 0.78)
    const desc = wrap(card.description, 30, 400, textWidth, title.lines.length > 2 ? 1 : 2)
    const descTop = titleTop + (title.lines.length - 1) * lineH + 62
    const kickerW = width(card.kicker, 26, 700) + 44
    const icons = card.icons.slice(0, 4)
    const iconSize = icons.length === 1 ? 72 : 60
    const iconsSvg = icons.map((id, i) => `<image href="${icon(id)}" x="${PAD + i * (iconSize + 16)}" y="${H - 54 - iconSize}" width="${iconSize}" height="${iconSize}"/>`).join('')

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="glow" cx="0.92" cy="0.05" r="0.75"><stop offset="0" stop-color="#FF9900" stop-opacity="0.28"/><stop offset="1" stop-color="#FF9900" stop-opacity="0"/></radialGradient>
    <radialGradient id="glow2" cx="0.02" cy="1" r="0.6"><stop offset="0" stop-color="#3B82F6" stop-opacity="0.18"/><stop offset="1" stop-color="#3B82F6" stop-opacity="0"/></radialGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#FFFFFF" stroke-opacity="0.045" stroke-width="1"/></pattern>
  </defs>
  <rect width="${W}" height="${H}" fill="#080B14"/>
  <rect width="${W}" height="${H}" fill="url(#grid)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  <rect width="${W}" height="${H}" fill="url(#glow2)"/>
  <rect x="${RIGHT - 68}" y="64" width="68" height="68" rx="16" fill="#101522" stroke="#FFFFFF" stroke-opacity="0.08"/>
  <path transform="translate(${RIGHT - 68 + 2},66)" d="M20 42h25a9 9 0 0 0 1-17.9A13 13 0 0 0 21.3 27 7.5 7.5 0 0 0 20 42z" fill="none" stroke="#FF9900" stroke-width="4" stroke-linejoin="round"/>
  <g transform="translate(0,111)">${textEl(card.brand, 38, 700, '#F3F5FA', RIGHT - 88)}</g>
  <g transform="translate(0,${chipY})">
    <rect x="${RIGHT - kickerW}" y="0" width="${kickerW}" height="46" rx="23" fill="#FF9900" fill-opacity="0.12" stroke="#FF9900" stroke-opacity="0.45"/>
    <g transform="translate(0,33)">${textEl(card.kicker, 26, 700, '#FFB547', RIGHT - 22)}</g>
  </g>
  ${title.lines.map((l, i) => `<g transform="translate(0,${titleTop + i * lineH})">${textEl(l, size, 700, '#FFFFFF')}</g>`).join('\n  ')}
  ${desc.lines.map((l, i) => `<g transform="translate(0,${descTop + i * 46})">${textEl(l, 30, 400, '#A3ADC6')}</g>`).join('\n  ')}
  ${iconsSvg}
  <g transform="translate(0,${H - 64})">${textEl(`${card.domain}  ·  ${card.tag}`, 26, 400, '#7D88A6')}</g>
</svg>`
    return new Resvg(svg, { font, fitTo: { mode: 'original' } }).render().asPng()
  }

  return {
    render,
    write(file, card) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, render(card))
    },
    close: () => rmSync(work, { recursive: true, force: true }),
  }
}
