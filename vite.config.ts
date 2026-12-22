import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import https from 'node:https'
import tls from 'node:tls'
import { defineConfig, type Connect, type Plugin } from 'vite'

// SLF's station measurements don't allow cross-origin requests, so the dev and preview servers
// forward them. Only station reads are forwarded. A hosted version needs the same small
// forward (planned for Phase 7).
const SLF_MEASURE = 'https://measurement-api.slf.ch/public/api'
// Trust the operating system's certificates too (company networks often add their own).
const ca = (() => {
  try {
    return [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]
  } catch {
    return undefined
  }
})()
const slfForward: Connect.NextHandleFunction = (req, res, next) => {
  const path = req.url ?? ''
  if (req.method !== 'GET' || !/^\/imis\/(stations|station\/[A-Z0-9]{3,5}\/measurements)$/.test(path)) return next()
  const fail = (err: unknown) => {
    if (res.headersSent) return res.destroy()
    res.statusCode = 502
    res.end(JSON.stringify({ error: String(err) }))
  }
  https
    .get(SLF_MEASURE + path, { ca, timeout: 20_000 }, (upstream) => {
      res.statusCode = upstream.statusCode ?? 502
      res.setHeader('Content-Type', upstream.headers['content-type'] ?? 'application/json')
      res.setHeader('Cache-Control', 'max-age=600')
      upstream.pipe(res)
    })
    .on('timeout', function (this: { destroy(e: Error): void }) {
      this.destroy(new Error('SLF timeout'))
    })
    .on('error', fail)
}
const slfProxy = (): Plugin => ({
  name: 'slf-measure-forward',
  configureServer: (server) => void server.middlewares.use('/api/slf-measure', slfForward),
  configurePreviewServer: (server) => void server.middlewares.use('/api/slf-measure', slfForward),
})

// The phone app (phone/index.html) must start without a connection, so its own service worker keeps
// every file it needs. The list is only known after the build, so the worker is written here.
const phoneServiceWorker = (): Plugin => ({
  name: 'phone-service-worker',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = new Set<string>()
    const visit = (name: string) => {
      const chunk = bundle[name]
      if (chunk?.type !== 'chunk' || files.has(name)) return
      files.add(name)
      for (const f of [...(chunk.viteMetadata?.importedCss ?? []), ...(chunk.viteMetadata?.importedAssets ?? [])]) files.add(f)
      for (const f of [...chunk.imports, ...chunk.dynamicImports]) visit(f)
    }
    for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'phone') visit(chunk.fileName)
    // Fonts: only the Latin letters are used.
    for (const name of Object.keys(bundle)) {
      if (/(plex-sans-latin(-ext)?-wght-normal|source-serif-4-latin-wght-italic).*woff2$/.test(name)) files.add(name)
    }
    const shell = ['phone/', ...[...files].filter((f) => !/\.woff2$/.test(f) || /-latin(-ext)?-wght-(normal|italic)/.test(f)).sort(), 'phone/manifest.webmanifest', 'phone/icon-192.png']
    const source = readFileSync('src/phone/sw.template.js', 'utf8')
    const version = createHash('sha256').update(shell.join() + source + readFileSync('phone/index.html', 'utf8')).digest('hex').slice(0, 10)
    this.emitFile({ type: 'asset', fileName: 'phone/sw.js', source: source.replace('__VERSION__', version).replace('__SHELL__', JSON.stringify(shell.map((f) => base + f))) })
  },
})

// Where the site lives: '/' locally, '/firn/' on GitHub Pages (set by the Pages workflow).
const base = process.env.BASE_PATH ?? '/'

// Cesium loads its web workers, widgets and assets at runtime from CESIUM_BASE_URL.
// scripts/copy-cesium.mjs puts them in public/cesium (runs after npm install).
export default defineConfig({
  base,
  plugins: [react(), slfProxy(), phoneServiceWorker()],
  build: { rollupOptions: { input: { main: 'index.html', phone: 'phone/index.html' } } },
  server: {
    // The map data is ~75,000 files (public/tiles, public/models) plus gigabytes of raw downloads
    // (data/). Watching them made the dev server slow to answer and use gigabytes of memory.
    watch: {
      ignored: ['**/data/**', '**/public/tiles/**', '**/public/models/**', '**/public/cesium/**', '**/dist/**', '**/style-tests/**'],
    },
  },
  define: {
    CESIUM_BASE_URL: JSON.stringify(base + 'cesium'),
  },
})
