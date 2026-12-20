import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * يشغّل دالة الخادم api/analyze.ts محلياً أثناء التطوير (npm run dev)
 * بنفس الطريقة التي تعمل بها على Vercel، حتى لا يظهر مفتاح الـ API في الواجهة.
 */
function localApi(env: Record<string, string>): Plugin {
  return {
    name: 'local-api',
    configureServer(server: ViteDevServer) {
      for (const [k, v] of Object.entries(env)) {
        if (k === 'ANTHROPIC_API_KEY' || k === 'AI_MODEL') process.env[k] = v
      }
      // كل ملف في مجلد api/ يصبح نقطة خادم بنفس اسمه (مثل /api/analyze و /api/assistant)
      for (const name of ['analyze', 'assistant', 'me']) {
        server.middlewares.use(`/api/${name}`, async (req: IncomingMessage, res: ServerResponse) => {
          try {
            const chunks: Buffer[] = []
            for await (const c of req) chunks.push(c as Buffer)
            const mod = await server.ssrLoadModule(`/api/${name}.ts`)
            const handler = req.method === 'POST' ? mod.POST : mod.GET
            const response: Response = await handler(
              new Request(`http://localhost/api/${name}`, {
                method: req.method,
                headers: { 'content-type': 'application/json' },
                body: req.method === 'POST' ? Buffer.concat(chunks).toString() : undefined,
              }),
            )
            res.statusCode = response.status
            res.setHeader('content-type', response.headers.get('content-type') ?? 'application/json; charset=utf-8')
            // نمرر الرد تدريجياً حتى يعمل البث (Streaming) أثناء التطوير
            if (response.body) for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) res.write(part)
            res.end()
          } catch (err) {
            res.statusCode = 500
            res.setHeader('content-type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ error: 'local_api_failed', detail: String(err) }))
          }
        })
      }
    },
  }
}

/**
 * يولّد عامل الخدمة (sw.js) بعد البناء مع قائمة بكل ملفات الموقع، لتعمل المنصة بدون إنترنت.
 * كل بناء جديد ينتج رقم إصدار جديد، فيعرف المتصفح أن هناك تحديثاً.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist'
  const skip = /(^|\/)(sw\.js|\.htaccess|_headers|_redirects|\.assetsignore)$|\.woff$|\.map$/
  return {
    name: 'sahaba-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const files: string[] = []
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name)
          if (statSync(full).isDirectory()) walk(full)
          else files.push(relative(outDir, full).split(sep).join('/'))
        }
      }
      walk(outDir)
      const list = files.filter((f) => !skip.test(f) && f !== 'index.html').sort()
      const template = readFileSync(fileURLToPath(new URL('./pwa/sw.template.js', import.meta.url)), 'utf8')
      const hash = createHash('sha256').update(template)
      for (const f of [...list, 'index.html']) hash.update(f).update(readFileSync(join(outDir, f)))
      const version = hash.digest('hex').slice(0, 12)
      const precache = JSON.stringify(['/', ...list.map((f) => `/${f}`)])
      writeFileSync(join(outDir, 'sw.js'), template.replace('__VERSION__', version).replace('__PRECACHE__', precache))
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), tailwindcss(), localApi(env), serviceWorker()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      chunkSizeWarningLimit: 1600,
    },
  }
})
