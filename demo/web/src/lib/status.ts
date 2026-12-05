import { formatSpan } from './format'
import { demoName, parseTitle } from './title'
import { playWindow, type QueueItem } from './types'

/** Key shared by an album's tile and the status bar: "<artist dir>/<album dir>". */
export function albumKey(item: QueueItem): string {
  return `${item.artist.dir ?? ''}/${item.album.dir ?? ''}`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const length = (items: QueueItem[]) => items.reduce((sum, it) => sum + playWindow(it.track).length, 0)

export type Release = 'album' | 'EP' | 'single'

/**
 * Release type from track count and length (Apple Music's rule; vox versions and
 * placeholders don't count):
 * - single: 1-3 tracks, each under 10 minutes, under 30 minutes in all
 * - EP: 4-6 tracks under 30 minutes, or 1-3 tracks with one of 10+ minutes
 * - album: 7+ tracks, or 30+ minutes
 */
export function releaseType(items: QueueItem[]): Release {
  const total = length(items)
  if (items.length >= 7 || total >= 30 * 60) return 'album'
  if (items.length >= 4 || items.some((it) => playWindow(it.track).length >= 10 * 60)) return 'EP'
  return 'single'
}

/** Nothing open: "12 items", "5 albums, 1 EP, 6 singles", "4.5 hours" (the middle part is left off on phones). */
export function libraryStatus(queue: QueueItem[]): { items: string; breakdown: string; length: string } {
  const groups = new Map<string, QueueItem[]>()
  for (const it of queue) groups.set(albumKey(it), [...(groups.get(albumKey(it)) ?? []), it])
  const counts: Record<Release, number> = { album: 0, EP: 0, single: 0 }
  for (const g of groups.values()) counts[releaseType(g)]++
  const breakdown = (Object.keys(counts) as Release[])
    .filter((k) => counts[k] > 0)
    .map((k) => plural(counts[k], k))
    .join(', ')
  return { items: plural(groups.size, 'item'), breakdown, length: formatSpan(length(queue)) }
}

/**
 * Bottom bar text inside an album, as in iTunes:
 * - an album open: "6 items, 23 minutes" (+ "tentative titles" / "some tentative titles")
 * - its current track: "1 of 6 items, 4 minutes" (+ "tentative title")
 * A tentative title is a demo name (leading underscore).
 */
export function statusText(queue: QueueItem[], openKey: string | null, currentIndex: number | null): string | null {
  const album = openKey ? queue.filter((it) => albumKey(it) === openKey) : []
  if (!album.length) return null
  const track = album.find((it) => it.index === currentIndex)
  if (track) {
    const parts = [`1 of ${plural(album.length, 'item')}`, formatSpan(length([track]))]
    if (parseTitle(track.track.title).demo) parts.push('tentative title')
    return parts.join(', ')
  }
  const parts = [plural(album.length, 'item'), formatSpan(length(album))]
  const names = [demoName(album[0].album.title).demo, ...album.map((it) => parseTitle(it.track.title).demo)]
  const demos = names.filter(Boolean).length
  if (demos === names.length) parts.push('tentative titles')
  else if (demos > 0) parts.push('some tentative titles')
  return parts.join(', ')
}
