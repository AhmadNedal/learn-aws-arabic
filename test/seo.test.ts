import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { headHtml } from '@/seo/head'
import { ogImagePath, publicPaths, seoFor } from '@/seo/meta'
// @ts-expect-error plain ESM build script without type declarations
import { createOgRenderer, segments, woffToSfnt } from '../scripts/og-images.mjs'

const root = join(__dirname, '..')
const paths = publicPaths()

describe('page metadata', () => {
  it('gives every public page a unique title and description of a search-friendly length', () => {
    const titles = new Set<string>()
    const descriptions = new Set<string>()
    for (const path of paths) {
      const m = seoFor(path)
      expect(m.noindex, path).toBe(false)
      expect(titles.has(m.title), `duplicate title on ${path}`).toBe(false)
      expect(descriptions.has(m.description), `duplicate description on ${path}`).toBe(false)
      titles.add(m.title)
      descriptions.add(m.description)
      expect(m.title.length, path).toBeLessThanOrEqual(70)
      expect(m.description.length, path).toBeGreaterThanOrEqual(70)
      expect(m.description.length, path).toBeLessThanOrEqual(158)
    }
  })

  it('points every page at its own share image with real AWS icons', () => {
    for (const path of paths) {
      const m = seoFor(path)
      expect(m.image, path).toBe(ogImagePath(path))
      expect(m.kicker.length, path).toBeGreaterThan(0)
      expect(m.icons.length, path).toBeGreaterThan(0)
      expect(m.icons.length, path).toBeLessThanOrEqual(4)
      for (const icon of m.icons) expect(existsSync(join(root, 'public/aws-icons', `${icon}.svg`)), `${path}: ${icon}`).toBe(true)
    }
    expect(seoFor('/').image).toBe('/og/default.png')
  })

  it('keeps private and account pages out of the index with the default image', () => {
    for (const path of ['/builder', '/settings', '/cloud/scans/abc', '/exams/clf/run', '/no-such-page']) {
      const m = seoFor(path)
      expect(m.noindex, path).toBe(true)
      expect(m.image, path).toBe('/og/default.png')
      expect(headHtml(m)).not.toContain('rel="canonical"')
    }
  })

  it('writes valid structured data with the page image on learning resources', () => {
    for (const path of paths) {
      const m = seoFor(path)
      for (const ld of m.jsonLd) {
        expect(ld['@context'], path).toBe('https://schema.org')
        expect(JSON.parse(JSON.stringify(ld))).toEqual(ld)
        if (['TechArticle', 'Course', 'Quiz', 'LearningResource'].includes(ld['@type'] as string)) expect(ld.image, path).toBe(`https://aws.ahmadnedal.me${m.image}`)
      }
    }
    const org = seoFor('/').jsonLd.find((x) => x['@type'] === 'EducationalOrganization')
    expect(org?.logo).toBeTruthy()
    expect(seoFor('/k8s-lab').jsonLd.some((x) => x.learningResourceType === 'Interactive lab')).toBe(true)
  })

  it('describes the share image in the head', () => {
    const html = headHtml(seoFor('/services/ec2'))
    expect(html).toContain('og:image" content="https://aws.ahmadnedal.me/og/services/ec2.png"')
    expect(html).toContain('og:image:alt')
  })
})

describe('share image text layout', () => {
  const kinds = (text: string) => segments(text).map((s: { kind: string; text: string }) => `${s.kind}:${s.text}`)

  it('keeps Latin phrases as one left-to-right run inside Arabic text', () => {
    expect(kinds('ما هي Amazon EC2 بالعربي')).toEqual(['ar:ما هي', 'lt:Amazon EC2', 'ar:بالعربي'])
    expect(kinds('kubectl وAmazon EKS')).toEqual(['lt:kubectl', 'ar:و', 'lt:Amazon EKS'])
  })

  it('splits trailing punctuation off Latin runs so it lands at the end of the right-to-left line', () => {
    expect(kinds('خدمات AWS.')).toEqual(['ar:خدمات', 'lt:AWS', 'nt:.'])
    expect(kinds('خدمات AWS، مع')).toEqual(['ar:خدمات', 'lt:AWS', 'nt:،', 'ar:مع'])
    expect(kinds('(50 خدمة)')).toEqual(['nt:(', 'lt:50', 'ar:خدمة', 'nt:)'])
  })

  it('keeps inner punctuation of Latin words', () => {
    expect(kinds('امتحان CLF-C02 تجريبي')).toEqual(['ar:امتحان', 'lt:CLF-C02', 'ar:تجريبي'])
    expect(kinds('aws.ahmadnedal.me')).toEqual(['lt:aws.ahmadnedal.me'])
  })
})

describe('share image rendering', () => {
  const fontDir = join(root, 'node_modules/@fontsource/ibm-plex-sans-arabic/files')

  it('converts WOFF fonts to sfnt with a new family name', () => {
    const sfnt: Buffer = woffToSfnt(readFileSync(join(fontDir, 'ibm-plex-sans-arabic-latin-400-normal.woff')), 'Test Family', 'Regular')
    expect(sfnt.readUInt32BE(0)).toBe(0x00010000)
    expect(sfnt.includes(Buffer.from('Test Family', 'utf16le').swap16())).toBe(true)
  })

  it('renders a 1200x630 PNG card', () => {
    const og = createOgRenderer({ fontDir, iconDir: join(root, 'public/aws-icons') })
    try {
      const png: Buffer = og.render({ title: 'ما هي Amazon EC2؟', description: 'خوادم افتراضية قابلة للتوسع (مع أمثلة).', kicker: 'خدمات AWS', icons: ['ec2'], brand: 'سحابة', tag: 'مجاني', domain: 'aws.ahmadnedal.me' })
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
    } finally {
      og.close()
    }
  }, 30_000)
})
