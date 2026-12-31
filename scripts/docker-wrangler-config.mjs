/**
 * Generates the Wrangler configs used by the Docker image from wrangler.jsonc, so the image never drifts from production config.
 *
 *   node scripts/docker-wrangler-config.mjs bundle <out>   config for `wrangler deploy --dry-run` (no custom build step)
 *   node scripts/docker-wrangler-config.mjs runtime <out>  config for `wrangler dev` on the pre-bundled worker (no bundling, no aliases)
 */
import { readFileSync, writeFileSync } from 'node:fs'

// Parses JSONC: drops line and block comments outside strings plus trailing commas, then uses JSON.parse
function parseJsonc(text) {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      if (i === -1) throw new Error('Unterminated block comment in wrangler.jsonc')
      i++
    } else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

const [mode, out] = process.argv.slice(2)
if (!['bundle', 'runtime'].includes(mode) || !out) {
  console.error('Usage: node scripts/docker-wrangler-config.mjs <bundle|runtime> <out>')
  process.exit(1)
}

const config = parseJsonc(readFileSync('wrangler.jsonc', 'utf8'))
// The site is already built by the Dockerfile; the custom build step would rebuild it on every start
delete config.build
delete config.$schema

if (mode === 'runtime') {
  // The worker is bundled at image build time, so the runtime only needs the bundle and the static assets
  config.main = 'worker/index.js'
  config.no_bundle = true
  delete config.alias
  config.assets = { ...config.assets, directory: './dist' }
}

writeFileSync(out, JSON.stringify(config, null, 2) + '\n')
console.log(`Wrote ${out} (${mode})`)
