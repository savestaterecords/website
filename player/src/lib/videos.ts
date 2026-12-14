import { trackVideoLink } from './lyrics'
import { fold } from './search'
import { demoName, parseTitle } from './title'
import type { QueueItem } from './types'
import { splitTitle, videoId, type Playlist } from './youtube'

/** Playlists of music videos (not behind-the-scenes), matched to tracks by artist. */
const MUSIC_VIDEO_LISTS = new Set(['XROSZ', 'lllll', 'reset memory', 'Posadas'])

/**
 * The music video for a track: the lyrics site's PV link if it has one; otherwise a video in
 * the artist's music-video playlist whose title ("Yesterday | XROSZ | ...") names the track.
 */
export function videoFor(item: QueueItem, lists: Playlist[] | null): string | null {
  const title = parseTitle(item.track.title).title
  const pv = videoId(trackVideoLink(item.artist.name, demoName(item.album.title).name, title))
  if (pv) return pv
  const artist = fold(item.artist.name)
  const list = lists?.find((l) => MUSIC_VIDEO_LISTS.has(l.label) && fold(l.label) === artist)
  const want = fold(title)
  return list?.videos.find((v) => fold(splitTitle(v.title)[0]) === want)?.id ?? null
}
