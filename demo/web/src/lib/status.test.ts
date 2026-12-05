import { describe, expect, it } from 'vitest'
import { albumKey, libraryStatus, statusText } from './status'
import type { Album, Artist, QueueItem, Track } from './types'

const artist: Artist = { dir: 'XROSZ', name: 'XROSZ', albums: [] }
function album(title: string): Album {
  return { dir: title, title, year: null, release_order: null, art: null, tracks: [] }
}
function item(index: number, al: Album, title: string, duration: number): QueueItem {
  const track = { path: `${al.dir}/${title}.wav`, number: index + 1, title, duration } as Track
  return { index, track, album: al, artist }
}

describe('statusText', () => {
  const debut = album('_Debut')
  const panda = album('_Panda')
  const deliverance = album('Deliverance')
  const q = [
    item(0, debut, '_Shklarp', 120),
    item(1, debut, 'Real Song', 180),
    item(2, panda, '_Panda', 60),
    item(3, deliverance, 'Enough', 30),
  ]
  const key = (i: number) => albumKey(q[i])

  it('counts releases by type with nothing open', () => {
    expect(statusText(q, null, 0)).toBeNull()
    expect(libraryStatus(q)).toEqual({ items: '3 items', breakdown: '3 singles', length: '7 minutes' })
    const lp = album('LP')
    const ep = album('EP')
    const big = [
      ...Array.from({ length: 7 }, (_, i) => item(i, lp, `t${i}`, 60)),
      ...Array.from({ length: 4 }, (_, i) => item(7 + i, ep, `e${i}`, 60)),
      item(11, album('Long'), 'drone', 11 * 60),
      item(12, album('One'), 'song', 200),
    ]
    expect(libraryStatus(big).breakdown).toBe('1 album, 2 EPs, 1 single')
  })
  it('totals the open album and notes tentative titles', () => {
    expect(statusText(q, key(0), null)).toBe('2 items, 5 minutes, some tentative titles')
    expect(statusText(q, key(2), null)).toBe('1 item, 1 minute, tentative titles')
    expect(statusText(q, key(3), 0)).toBe('1 item, 30 seconds')
  })
  it('scopes to the current track when it is in the open album', () => {
    expect(statusText(q, key(0), 0)).toBe('1 of 2 items, 2 minutes, tentative title')
    expect(statusText(q, key(0), 1)).toBe('1 of 2 items, 3 minutes')
  })
})
