/**
 * يولّد بعد البناء نسخة HTML جاهزة لكل صفحة عامة (عنوان ووصف وبيانات منظمة ومحتوى حقيقي)،
 * وخريطة الموقع sitemap.xml وملف robots.txt.
 * index.html يبقى غلافاً للتطبيق بدون فهرسة، ويُقدَّم للصفحات الخاصة مثل /builder.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { createOgRenderer } from './og-images.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')

/** Source files whose last commit date is a page's real modification date (sitemap lastmod) */
function sourcesFor(path) {
  const [section, sub] = path.split('/').filter(Boolean)
  if (!section) return ['src/pages/Landing.tsx', 'src/seo']
  const map = {
    services: ['src/data/awsServices.ts', 'src/data/docs'],
    glossary: ['src/data/glossary.ts'],
    exams: ['src/data/exams'],
    paths: ['src/data/learningPaths.ts'],
    challenges: [sub === 'fix' ? 'src/data/fixChallenges.ts' : 'src/data/challenges.ts'],
    interviews: ['src/data/interviews.ts'],
    templates: ['src/data/templates.ts'],
    daily: ['src/pages/Daily.tsx', 'src/data/exams'],
    'docker-lab': ['src/pages/DockerLab.tsx', 'src/services/dockerSim.ts', 'src/services/dockerAwsSim.ts'],
    'k8s-lab': ['src/pages/K8sLab.tsx', 'src/services/k8sSim.ts'],
  }
  return map[section] ?? ['src']
}

const dateCache = new Map()
/** Last commit date (YYYY-MM-DD) touching the files, or undefined when git history is unavailable */
function lastModified(files) {
  const key = files.join('|')
  if (!dateCache.has(key)) {
    let date
    try {
      date = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...files], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined
    } catch {
      date = undefined
    }
    dateCache.set(key, date)
  }
  return dateCache.get(key)
}

/** Preloads the Arabic body and heading fonts so the first text paints in the final font */
function fontPreloads() {
  const files = readdirSync(join(dist, 'assets')).filter((f) => /^ibm-plex-sans-arabic-arabic-(400|700)-normal-.*\.woff2$/.test(f))
  return files.map((f) => `<link rel="preload" href="/assets/${f}" as="font" type="font/woff2" crossorigin />`).join('\n    ')
}

const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' })
try {
  const { seoFor, shellMeta, publicPaths } = await server.ssrLoadModule('/src/seo/meta.ts')
  const { headHtml } = await server.ssrLoadModule('/src/seo/head.ts')
  const { staticBody } = await server.ssrLoadModule('/src/seo/staticHtml.ts')
  const { SITE_URL, SITE_NAME, absolute } = await server.ssrLoadModule('/src/seo/site.ts')
  const { t } = await server.ssrLoadModule('/src/localization/index.ts')

  const preloads = fontPreloads()
  const shell = readFileSync(join(dist, 'index.html'), 'utf8').replace('<!--seo:start-->', `${preloads}\n    <!--seo:start-->`)
  const START = '<!--seo:start-->'
  const END = '<!--seo:end-->'
  if (!shell.includes(START) || !shell.includes(END) || !shell.includes('<div id="root"></div>')) throw new Error('index.html: علامات SEO أو #root غير موجودة')

  const render = (meta, body) => shell.replace(new RegExp(`${START}[\\s\\S]*?${END}`), `${START}\n    ${headHtml(meta)}\n    ${END}`).replace('<div id="root"></div>', `<div id="root">${body}</div>`)

  // الغلاف: نفس الوسوم العامة لكن بدون فهرسة (يُقدَّم لأي مسار غير منشور)
  writeFileSync(join(dist, 'index.html'), render(shellMeta(), ''))

  const paths = publicPaths()
  const og = createOgRenderer({ fontDir: join(root, 'node_modules/@fontsource/ibm-plex-sans-arabic/files'), iconDir: join(root, 'public/aws-icons') })
  try {
    for (const path of paths) {
      const meta = seoFor(path)
      if (meta.noindex) throw new Error(`صفحة عامة معلّمة بعدم الفهرسة: ${path}`)
      const file = path === '/' ? 'home.html' : `${path.slice(1)}.html`
      const out = join(dist, file)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, render(meta, `<div data-prerender>${staticBody(meta)}</div>`))
      // The home page keeps its hand-made share image
      if (path !== '/')
        og.write(join(dist, meta.image), { title: meta.heading, description: meta.description, kicker: meta.kicker, icons: meta.icons, brand: SITE_NAME, tag: t.seo.cardTag, domain: new URL(SITE_URL).host })
    }
  } finally {
    og.close()
  }

  const urls = paths.map((path) => {
    const lastmod = lastModified(sourcesFor(path))
    return `  <url><loc>${absolute(path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<priority>${seoFor(path).priority.toFixed(1)}</priority></url>`
  })
  writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`)
  writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`)

  // A plain-text map of the site for AI assistants and answer engines (llmstxt.org)
  const home = seoFor('/')
  const groups = new Map()
  for (const path of paths.slice(1)) {
    const m = seoFor(path)
    if (!groups.has(m.kicker)) groups.set(m.kicker, [])
    groups.get(m.kicker).push(`- [${m.heading}](${absolute(path)}): ${m.description}`)
  }
  const llms = [`# ${SITE_NAME}`, '', `> ${home.description}`, '', ...[...groups].flatMap(([name, lines]) => [`## ${name}`, '', ...lines, ''])]
  writeFileSync(join(dist, 'llms.txt'), `${llms.join('\n').trim()}\n`)

  console.log(`prerender: ${paths.length} صفحة + ${paths.length - 1} صورة مشاركة + sitemap.xml + robots.txt + llms.txt`)
} finally {
  await server.close()
}
