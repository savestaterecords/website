import type { QueueItem } from './types'

/** A held place for a track number with no audio; `name` comes from the album's tracklist. */
export interface Slot {
  slot: number
  name?: string
}

/**
 * Numbered tracks with held slots for missing numbers, then unnumbered ones.
 * Slots run from 1 to the highest track number or the tracklist's length, whichever is larger.
 */
export function withSlots(items: QueueItem[], tracklist: string[] = []): (QueueItem | Slot)[] {
  const numbered = items.filter((it) => it.track.number != null)
  const max = Math.max(tracklist.length, ...numbered.map((it) => it.track.number!))
  const out: (QueueItem | Slot)[] = []
  for (let n = 1; n <= max; n++) {
    const here = numbered.filter((it) => it.track.number === n)
    if (here.length) out.push(...here)
    else out.push({ slot: n, name: tracklist[n - 1] || undefined })
  }
  // tracks numbered 0 sort before 1; keep them first
  const zero = numbered.filter((it) => it.track.number === 0)
  return [...zero, ...out, ...items.filter((it) => it.track.number == null)]
}
