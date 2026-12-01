import { describe, expect, it } from 'vitest'
import { withSlots } from './slots'
import type { QueueItem } from './types'

const item = (number: number | null, title = `t${number}`) =>
  ({ track: { number, title } }) as unknown as QueueItem

describe('withSlots', () => {
  it('holds numbered gaps, unnumbered last', () => {
    const out = withSlots([item(1), item(2), item(5), item(null, 'loose')])
    expect(out.map((x) => (typeof x === 'number' ? `[${x}]` : x.track.title))).toEqual(['t1', 't2', '[3]', '[4]', 't5', 'loose'])
  })
  it('no numbers, no slots', () => {
    expect(withSlots([item(null, 'a'), item(null, 'b')]).length).toBe(2)
  })
})
