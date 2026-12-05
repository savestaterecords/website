import { formatSpan } from './format'
import { demoName, parseTitle } from './title'
import { playWindow, type QueueItem } from './types'

/** Key shared by an album's tile and the status bar: "<artist dir>/<album dir>". */
export function albumKey(item: QueueItem): string {
  return `${item.artist.dir ?? ''}/${item.album.dir ?? ''}`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const length = (items: QueueItem[]) => items.reduce((sum, it) => sum + playWindow(it.track).length, 0)

/**
 * Bottom bar text, as in iTunes:
 * - nothing open: "14 albums, 3.2 hours"
 * - an album open: "6 items, 23 minutes" (+ "tentative titles" / "some tentative titles")
 * - its current track: "1 of 6 items, 4 minutes" (+ "tentative title")
 * A tentative title is a demo name (leading underscore).
 */
export function statusText(queue: QueueItem[], openKey: string | null, currentIndex: number | null): string {
  const album = openKey ? queue.filter((it) => albumKey(it) === openKey) : []
  if (!album.length) {
    const albums = new Set(queue.map(albumKey)).size
    return `${plural(albums, 'album')}, ${formatSpan(length(queue))}`
  }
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
