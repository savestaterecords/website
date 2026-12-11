import entries, { type LyricEntry, type LyricModule } from 'virtual:lyrics'

export interface LyricBlock {
  kind: 'lyrics' | 'feature' | 'scripture'
  text: string
}

/** "reset memory" -> "reset-memory", "Dream Eater" -> "dream-eater", "Yūrei" -> "yurei". */
export function slugify(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/**
 * The lyrics site's entry for a track: same artist slug and track slug (file name without its
 * number). If several releases have the song, prefer one whose folder names the album.
 */
export function findLyric(artist: string, album: string, title: string, all: LyricEntry[] = entries): LyricEntry | undefined {
  const a = slugify(artist)
  const t = slugify(title)
  const hits = all.filter((e) => e.artist === a && e.file.replace(/^\d+-/, '') === t)
  const al = slugify(album)
  return hits.find((e) => al && e.release.replace(/^[a-z]\d{2}-/, '').startsWith(al)) ?? hits[0]
}

/** Lines trimmed of the source's indentation, no blank lines at the ends, runs of blank lines kept to one. */
export function cleanText(text: string): string {
  return text
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

type People = string | string[] | { original: string }

function names(p: People | undefined): string | null {
  if (!p) return null
  const list = (Array.isArray(p) ? p : [typeof p === 'string' ? p : p.original]).map((s) => s.trim()).filter(Boolean)
  if (!list.length) return null
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`
}

/** "Music by Rain · Lyrics by Dan", or "Music and lyrics by Rain" when they're the same people. */
export function creditLine(mod: LyricModule): string | null {
  const c = mod.default.head.composition
  const music = names(c?.music)
  const lyrics = names(c?.lyrics)
  if (music && lyrics && music.toLowerCase() === lyrics.toLowerCase()) return `Music and lyrics by ${music}`
  return [music && `Music by ${music}`, lyrics && `Lyrics by ${lyrics}`].filter(Boolean).join(' · ') || null
}

export function toBlocks(mod: LyricModule): LyricBlock[] {
  const pick = (t: string | { original: string }) => cleanText(typeof t === 'string' ? t : t.original)
  const body = mod.default.body
  if ('blocks' in body) return body.blocks.map((b) => ({ kind: b.type, text: pick(b.text) }))
  return [{ kind: 'lyrics', text: pick(body.lyrics) }]
}

/** The music video link the lyrics site has for a track (its `PV`), or null. */
export async function trackVideoLink(artist: string, album: string, title: string): Promise<string | null> {
  const entry = findLyric(artist, album, title)
  if (!entry) return null
  return (await entry.load()).default.head.PV ?? null
}
