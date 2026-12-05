import { formatSpan } from './format'
import { demoName, parseTitle } from './title'
import { playWindow, type QueueItem } from './types'

/** Key shared by an album's tile and the status bar: "<artist dir>/<album dir>". */
export function albumKey(item: QueueItem): string {
  return `${item.artist.dir ?? ''}/${item.album.dir ?? ''}`
}

/**
 * Bottom bar text, as in iTunes: "8 of 72 items, 31 minutes, some demo titles".
 * The selection is the open album; the demo note covers its title and track names.
 */
export function statusText(queue: QueueItem[], selected: QueueItem[] | null): string {
  const length = (items: QueueItem[]) => items.reduce((sum, it) => sum + playWindow(it.track).length, 0)
  const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`
  if (!selected?.length) return `${items(queue.length)}, ${formatSpan(length(queue))}`
  const parts = [`${selected.length} of ${items(queue.length)}`, formatSpan(length(selected))]
  const names = [demoName(selected[0].album.title).demo, ...selected.map((it) => parseTitle(it.track.title).demo)]
  const demos = names.filter(Boolean).length
  if (demos === names.length) parts.push('demo titles')
  else if (demos > 0) parts.push('some demo titles')
  return parts.join(', ')
}
