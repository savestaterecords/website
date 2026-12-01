import { defineConfig, type Plugin } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import fs from 'node:fs'
import path from 'node:path'

// Local end-to-end testing: `demos` publishes to a directory remote
// (default ../.dev/remote), and this serves it at /__data like R2 would,
// including Range requests (needed by the upcoming streaming player).
function localData(): Plugin {
  const root = path.resolve(process.env.DEMOS_DEV_REMOTE ?? path.join(import.meta.dirname, '../.dev/remote'))
  return {
    name: 'demos-local-data',
    configureServer(server) {
      server.middlewares.use('/__data', (req, res) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '')
        const file = path.join(root, rel)
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          res.statusCode = 404
          res.end()
          return
        }
        const size = fs.statSync(file).size
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Cache-Control', 'no-cache')
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
        if (m) {
          const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
          const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
          res.statusCode = 206
          res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
          res.setHeader('Content-Length', end - start + 1)
          fs.createReadStream(file, { start, end }).pipe(res)
          return
        }
        res.setHeader('Content-Length', size)
        fs.createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    localData(),
  ],
})
