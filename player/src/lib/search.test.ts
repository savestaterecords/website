import { describe, expect, it } from 'vitest'
import { fold, matches, terms } from './search'
import type { Album, Artist, QueueItem, Track } from './types'

const artist: Artist = { dir: 'XROSZ', name: 'XROSZ', albums: [] }
const album: Album = { dir: 'Album 01', title: '_Debut', year: 2028, release_order: 4, art: null, tracks: [] }
const item = (title: string) => ({ index: 0, artist, album, track: { title, path: `x/${title}.wav` } as Track }) as QueueItem

describe('search', () => {
  it('folds case, accents and demo underscores', () => {
    expect(fold('  _Évaporated   Ass ')).toBe('evaporated ass')
  })
  it('needs every word, across artist, album, title and tags', () => {
    expect(matches(item('_Hindu Jesus'), terms('hindu'))).toBe(true)
    expect(matches(item('_Hindu Jesus'), terms('xrosz debut jesus'))).toBe(true)
    expect(matches(item('[open] Sketch'), terms('open sketch'))).toBe(true)
    expect(matches(item('_Hindu Jesus'), terms('jesus panda'))).toBe(false)
    expect(matches(item('揺らめいていても'), terms('揺らめ'))).toBe(true)
    expect(matches(item('Anything'), terms('   '))).toBe(true)
  })
})
