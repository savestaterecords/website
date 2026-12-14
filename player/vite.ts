import type { Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'

// Build-time pieces every site using the player needs in its vite.config.ts.

// Lyrics, read-only from the lyrics site's data (../lyrics/src/data/lyrics/<artist>/<release>/<NN-slug>.ts).
// `virtual:lyrics` lists every lyric with a lazy import, so each one is its own chunk, loaded only when
// its track plays. Files marked `private: true` are left out of the build. No lyrics folder (e.g. on a
// machine without the lyrics repo): an empty list, and Now Playing falls back to placeholder text.
export const LYRICS = path.resolve(process.env.DEMOS_LYRICS ?? path.join(import.meta.dirname, '../lyrics/src/data/lyrics'))

export function lyrics(): Plugin {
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
