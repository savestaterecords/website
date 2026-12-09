import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite'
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

// Lyrics, read-only from the lyrics site's data (../../lyrics/src/data/lyrics/<artist>/<release>/<NN-slug>.ts).
// `virtual:lyrics` lists every lyric with a lazy import, so each one is its own chunk, loaded only when
// its track plays. Files marked `private: true` are left out of the build. No lyrics folder (e.g. on a
// machine without the lyrics repo): an empty list, and Now Playing falls back to placeholder text.
const LYRICS = path.resolve(process.env.DEMOS_LYRICS ?? path.join(import.meta.dirname, '../../lyrics/src/data/lyrics'))

function lyrics(): Plugin {
  const id = 'virtual:lyrics'
  return {
    name: 'demos-lyrics',
    resolveId: (source) => (source === id ? '\0' + id : null),
    load(resolved) {
      if (resolved !== '\0' + id) return null
      const files = fs.existsSync(LYRICS) ? (fs.readdirSync(LYRICS, { recursive: true }) as string[]) : []
      const entries = files
        .map((rel) => rel.split(path.sep))
        .filter((parts) => parts.length === 3 && parts[2].endsWith('.ts'))
        .filter((parts) => !/\bprivate\s*:\s*true\b/.test(fs.readFileSync(path.join(LYRICS, ...parts), 'utf8')))
        .sort((a, b) => a.join('/').localeCompare(b.join('/')))
        .map(([artist, release, file]) => {
          const abs = path.join(LYRICS, artist, release, file)
          this.addWatchFile(abs)
          const meta = JSON.stringify({ artist, release, file: file.replace(/\.ts$/, '') })
          return `  { ...${meta}, load: () => import(${JSON.stringify(abs)}) },`
        })
      return `export default [\n${entries.join('\n')}\n]\n`
    },
  }
}

export default defineConfig({
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), LYRICS] } },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    localData(),
    lyrics(),
  ],
})
