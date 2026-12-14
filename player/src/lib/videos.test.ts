import lyrics from 'virtual:lyrics'
import { describe, expect, it } from 'vitest'
import type { Album, Artist, QueueItem, Track } from './types'
import { videoFor } from './videos'
import type { Playlist } from './youtube'

const xrosz: Artist = { dir: 'XROSZ', name: 'XROSZ', albums: [] }
const album: Album = { dir: 'A', title: '_Debut', year: null, release_order: null, art: null, tracks: [] }
const item = (title: string, artist = xrosz) => ({ index: 0, artist, album, track: { title, path: `x/${title}.wav` } as Track }) as QueueItem
const lists: Playlist[] = [
  {
    id: 'a',
    label: 'XROSZ',
    title: 'XROSZ Music Videos',
    videos: [{ id: 'QQSONG00001', title: 'Qq Test Song | XROSZ | Official Music Video | dir. Bryan Yalta', thumb: '' }],
  },
  { id: 'b', label: 'BTS', title: 'SSR Behind the Scenes', videos: [{ id: 'BTSVIDEO001', title: 'Qq Bts Only | BTS', thumb: '' }] },
]

describe('videoFor', () => {
  it('finds a track in its artist\'s music-video playlist by title', () => {
    expect(videoFor(item('_Qq Test Song'), lists)).toBe('QQSONG00001')
    expect(videoFor(item('[open] qq test song'), lists)).toBe('QQSONG00001')
    expect(videoFor(item('Qq Other'), lists)).toBeNull()
  })
  it('ignores behind-the-scenes and other artists', () => {
    expect(videoFor(item('Qq Bts Only'), lists)).toBeNull()
    expect(videoFor(item('Qq Test Song', { dir: 'lllll', name: 'lllll', albums: [] }), lists)).toBeNull()
    expect(videoFor(item('Qq Test Song'), null)).toBeNull()
  })
  // needs the lyrics repo next to this one (it has Yesterday's video link)
  it.skipIf(!lyrics.length)("prefers the lyrics site's video link", () => {
    expect(videoFor(item('Yesterday'), null)).toMatch(/^[\w-]{11}$/)
  })
})
