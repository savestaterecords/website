// YouTube for the Video tab: playlist contents from the YouTube Data API, and the
// privacy-enhanced embed player. Requests carry only this site's origin as referrer
// (the key is restricted to *.savestate.fm), never the page path with the library secret.

const KEY = import.meta.env.VITE_YOUTUBE_KEY as string | undefined
const API = 'https://www.googleapis.com/youtube/v3'
export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com'

/** The label's playlists, in the order of the Video tab's buttons. Contents come from YouTube. */
export const PLAYLISTS = [
  { id: 'PLBYHJbyTSctIfDPGS_XOddg22eHwFRuop', label: 'XROSZ' },
  { id: 'PLBYHJbyTSctLjzI4VC866wAv961ANvY_A', label: 'lllll' },
  { id: 'PLBYHJbyTSctK4PNUP6xooxPb01joXdljn', label: 'reset memory' },
  { id: 'PLBYHJbyTSctKOcWjQmDWwRBCQs34MrvOD', label: 'Posadas' },
  { id: 'PLBYHJbyTSctKjMsZ1Hbk5T-BwR8wMYZMX', label: 'BTS' },
]

export interface Video {
  id: string
  title: string
  thumb: string
}

export interface Playlist {
  id: string
  /** short name on the button */
  label: string
  /** the playlist's title on YouTube */
  title: string
  videos: Video[]
}

export const hasYouTubeKey = !!KEY

async function api<T>(path: string, params: Record<string, string>): Promise<T> {
  const q = new URLSearchParams({ ...params, key: KEY ?? '' })
  const res = await fetch(`${API}/${path}?${q}`, { referrerPolicy: 'strict-origin-when-cross-origin' })
  if (!res.ok) throw new Error(`YouTube API ${res.status}`)
  return res.json() as Promise<T>
}

interface Thumbs {
  medium?: { url: string }
  high?: { url: string }
  default?: { url: string }
}

async function playlistVideos(id: string): Promise<Video[]> {
  const out: Video[] = []
  let page = ''
  do {
    const r = await api<{
      nextPageToken?: string
      items: { snippet: { title: string; resourceId: { videoId: string }; thumbnails: Thumbs } }[]
    }>('playlistItems', { part: 'snippet', maxResults: '50', playlistId: id, ...(page ? { pageToken: page } : {}) })
    for (const { snippet: s } of r.items) {
      // removed or private uploads stay in a playlist with a placeholder title and no thumbnail
      const thumb = s.thumbnails.medium?.url ?? s.thumbnails.high?.url ?? s.thumbnails.default?.url
      if (thumb) out.push({ id: s.resourceId.videoId, title: s.title, thumb })
    }
    page = r.nextPageToken ?? ''
  } while (page)
  return out
}

/** Videos by id, in the given order; ones YouTube no longer has (deleted, private) are left out. */
export async function videosById(ids: string[]): Promise<Video[]> {
  if (!KEY || !ids.length) return []
  const found = new Map<string, Video>()
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api<{ items: { id: string; snippet: { title: string; thumbnails: Thumbs } }[] }>('videos', {
      part: 'snippet',
      id: ids.slice(i, i + 50).join(','),
      maxResults: '50',
    })
    for (const { id, snippet: s } of r.items) {
      const thumb = s.thumbnails.medium?.url ?? s.thumbnails.high?.url ?? s.thumbnails.default?.url
      if (thumb) found.set(id, { id, title: s.title, thumb })
    }
  }
  return ids.flatMap((id) => found.get(id) ?? [])
}

let cached: Promise<Playlist[]> | null = null

/** All of PLAYLISTS with their current titles and videos (fetched once per visit). */
export function playlists(): Promise<Playlist[]> {
  if (!KEY) return Promise.resolve([])
  if (!cached) {
    cached = (async () => {
      const meta = await api<{ items: { id: string; snippet: { title: string } }[] }>('playlists', {
        part: 'snippet',
        id: PLAYLISTS.map((p) => p.id).join(','),
        maxResults: '50',
      })
      const titles = new Map(meta.items.map((p) => [p.id, p.snippet.title]))
      const videos = await Promise.all(PLAYLISTS.map((p) => playlistVideos(p.id)))
      return PLAYLISTS.map((p, i) => ({ ...p, title: titles.get(p.id) ?? '', videos: videos[i] }))
    })()
    cached.catch(() => (cached = null))
  }
  return cached
}

/** "Yesterday | XROSZ | Official Music Video | dir. Bryan Yalta" -> ["Yesterday", "XROSZ · Official Music Video · dir. Bryan Yalta"] */
export function splitTitle(title: string): [string, string] {
  const [main, ...rest] = title.split(' | ')
  return [main.trim(), rest.map((s) => s.trim()).join(' · ')]
}

/** Video id from a youtu.be / youtube.com link, as the lyrics site stores them (`youtu.be/ZLK5u2HR7ww`). */
export function videoId(link: string | null | undefined): string | null {
  if (!link) return null
  const m = /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([\w-]{11})/.exec(link)
  return m ? m[1] : /^[\w-]{11}$/.test(link.trim()) ? link.trim() : null
}

/** Never autoplays: YouTube only counts a view when the viewer presses play. */
export function embedUrl(id: string): string {
  const q = new URLSearchParams({ enablejsapi: '1', rel: '0', playsinline: '1', origin: location.origin })
  return `${EMBED_ORIGIN}/embed/${id}?${q}`
}

