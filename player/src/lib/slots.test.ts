import { describe, expect, it } from 'vitest'
import { withSlots } from './slots'
import type { QueueItem } from './types'

const item = (number: number | null, title = `t${number}`) => ({ track: { number, title } }) as unknown as QueueItem
const show = (xs: ReturnType<typeof withSlots>) =>
  xs.map((x) => ('slot' in x ? `[${x.slot}${x.name ? ' ' + x.name : ''}]` : x.track.title))

describe('withSlots', () => {
  it('holds numbered gaps, unnumbered last', () => {
    expect(show(withSlots([item(1), item(2), item(5), item(null, 'loose')]))).toEqual(['t1', 't2', '[3]', '[4]', 't5', 'loose'])
  })
  it('no numbers, no slots', () => {
    expect(withSlots([item(null, 'a'), item(null, 'b')]).length).toBe(2)
  })
  it('names slots from the tracklist and extends to its length', () => {
    const list = ['Revenged Ten Times', 'BlackLiquor', 'Old Habits', 'Downfall', 'Extra']
    expect(show(withSlots([item(1), item(2), item(4)], list))).toEqual(['t1', 't2', '[3 Old Habits]', 't4', '[5 Extra]'])
  })
})
