/**
 * يولّد بعد البناء نسخة HTML جاهزة لكل صفحة عامة (عنوان ووصف وبيانات منظمة ومحتوى حقيقي)،
 * وخريطة الموقع sitemap.xml وملف robots.txt.
 * index.html يبقى غلافاً للتطبيق بدون فهرسة، ويُقدَّم للصفحات الخاصة مثل /builder.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')

const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' })
try {
  const { seoFor, shellMeta, publicPaths } = await server.ssrLoadModule('/src/seo/meta.ts')
  const { headHtml } = await server.ssrLoadModule('/src/seo/head.ts')
  const { staticBody } = await server.ssrLoadModule('/src/seo/staticHtml.ts')
  const { SITE_URL, absolute } = await server.ssrLoadModule('/src/seo/site.ts')

  const shell = readFileSync(join(dist, 'index.html'), 'utf8')
  const START = '<!--seo:start-->'
  const END = '<!--seo:end-->'
  if (!shell.includes(START) || !shell.includes(END) || !shell.includes('<div id="root"></div>')) throw new Error('index.html: علامات SEO أو #root غير موجودة')

  const render = (meta, body) => shell.replace(new RegExp(`${START}[\\s\\S]*?${END}`), `${START}\n    ${headHtml(meta)}\n    ${END}`).replace('<div id="root"></div>', `<div id="root">${body}</div>`)

  // الغلاف: نفس الوسوم العامة لكن بدون فهرسة (يُقدَّم لأي مسار غير منشور)
  writeFileSync(join(dist, 'index.html'), render(shellMeta(), ''))

  const paths = publicPaths()
  for (const path of paths) {
    const meta = seoFor(path)
    if (meta.noindex) throw new Error(`صفحة عامة معلّمة بعدم الفهرسة: ${path}`)
    const file = path === '/' ? 'home.html' : `${path.slice(1)}.html`
    const out = join(dist, file)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, render(meta, `<div data-prerender>${staticBody(meta)}</div>`))
  }

  const today = new Date().toISOString().slice(0, 10)
  const urls = paths.map((path) => `  <url><loc>${absolute(path)}</loc><lastmod>${today}</lastmod><priority>${seoFor(path).priority.toFixed(1)}</priority></url>`)
  writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`)
  writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`)

  console.log(`prerender: ${paths.length} صفحة + sitemap.xml + robots.txt`)
} finally {
  await server.close()
}
