import type { QueueItem } from './types'

/** Numbered tracks with held slots for missing numbers (1..highest), then unnumbered ones. */
export function withSlots(items: QueueItem[]): (QueueItem | number)[] {
  const numbered = items.filter((it) => it.track.number != null)
  const max = Math.max(0, ...numbered.map((it) => it.track.number!))
  const out: (QueueItem | number)[] = []
  for (let n = 1; n <= max; n++) {
    const here = numbered.filter((it) => it.track.number === n)
    if (here.length) out.push(...here)
    else out.push(n)
  }
  // tracks numbered 0 sort before 1; keep them first
  const zero = numbered.filter((it) => it.track.number === 0)
  return [...zero, ...out, ...items.filter((it) => it.track.number == null)]
}
