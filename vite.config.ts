import react from '@vitejs/plugin-react'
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

// Where the site lives: '/' locally, '/firn/' on GitHub Pages (set by the Pages workflow).
const base = process.env.BASE_PATH ?? '/'

// Cesium loads its web workers, widgets and assets at runtime from CESIUM_BASE_URL.
// scripts/copy-cesium.mjs puts them in public/cesium (runs after npm install).
export default defineConfig({
  base,
  plugins: [react(), slfProxy()],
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
