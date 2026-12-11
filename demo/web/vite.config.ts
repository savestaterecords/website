import { defineConfig, searchForWorkspaceRoot, transformWithOxc, type Plugin } from 'vite'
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

// The streaming service worker (sw/sw.ts), served and built as /sw.js: it has to sit at the
// site root to control /__stream/*, and has no imports, so a plain transpile is enough.
const SW_SRC = path.join(import.meta.dirname, 'sw/sw.ts')

async function swCode(): Promise<string> {
  return (await transformWithOxc(fs.readFileSync(SW_SRC, 'utf8'), SW_SRC)).code
}

function serviceWorker(): Plugin {
  return {
    name: 'demos-sw',
    configureServer(server) {
      server.middlewares.use('/sw.js', async (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(await swCode())
      })
    },
    async generateBundle() {
      this.addWatchFile(SW_SRC)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: await swCode() })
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
          // the music video link, read here so the library can show a video icon without loading the lyric
          const pv = /\bPV\s*:\s*["'`]([^"'`]*)["'`]/.exec(fs.readFileSync(abs, 'utf8'))?.[1] || undefined
          const meta = JSON.stringify({ artist, release, file: file.replace(/\.ts$/, ''), pv })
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
    serviceWorker(),
  ],
})
