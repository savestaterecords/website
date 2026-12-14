import { demoName, parseTitle } from './title'
import type { QueueItem } from './types'

/** Lowercase, accents and demo underscores dropped: "_Évaporated Ass" -> "evaporated ass". */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Words of a query; every word has to appear somewhere in the track's artist, album or title. */
export function terms(query: string): string[] {
  return fold(query).split(' ').filter(Boolean)
}

export function matches(item: QueueItem, words: string[]): boolean {
  if (!words.length) return true
  const t = parseTitle(item.track.title)
  const hay = fold([item.artist.name, demoName(item.album.title).name, t.title, ...t.tags].join(' '))
  return words.every((w) => hay.includes(w))
}
