import { describe, expect, it } from 'vitest'
import { formatSpan } from './format'
import { statusText } from './status'
import type { Album, Artist, QueueItem, Track } from './types'

const artist: Artist = { dir: 'XROSZ', name: 'XROSZ', albums: [] }
function album(title: string): Album {
  return { dir: title, title, year: null, release_order: null, art: null, tracks: [] }
}
function item(index: number, al: Album, title: string, duration: number): QueueItem {
  const track = { path: `${al.dir}/${title}.wav`, number: index + 1, title, duration } as Track
  return { index, track, album: al, artist }
}

describe('formatSpan', () => {
  it('picks the unit like iTunes', () => {
    expect(formatSpan(1)).toBe('1 second')
    expect(formatSpan(45)).toBe('45 seconds')
    expect(formatSpan(60)).toBe('1 minute')
    expect(formatSpan(52 * 60 + 10)).toBe('52 minutes')
    expect(formatSpan(3600)).toBe('1 hour')
    expect(formatSpan(6.2 * 3600)).toBe('6.2 hours')
    expect(formatSpan(86400)).toBe('1 day')
    expect(formatSpan(1.55 * 86400)).toBe('1.6 days')
  })
})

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
  it('totals the library with nothing selected', () => {
    expect(statusText(q, null)).toBe('4 items, 7 minutes')
  })
  it('notes demo titles in the open album', () => {
    expect(statusText(q, q.slice(0, 2))).toBe('2 of 4 items, 5 minutes, some demo titles')
    expect(statusText(q, q.slice(2, 3))).toBe('1 of 4 items, 1 minute, demo titles')
    expect(statusText(q, q.slice(3))).toBe('1 of 4 items, 30 seconds')
  })
})
