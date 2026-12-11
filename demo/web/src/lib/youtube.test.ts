import { describe, expect, it } from 'vitest'
import { splitTitle, videoId } from './youtube'

describe('youtube', () => {
  it('reads video ids from the links the lyrics site stores', () => {
    expect(videoId('youtu.be/ZLK5u2HR7ww')).toBe('ZLK5u2HR7ww')
    expect(videoId('https://www.youtube.com/watch?v=ZLK5u2HR7ww&t=3')).toBe('ZLK5u2HR7ww')
    expect(videoId('ZLK5u2HR7ww')).toBe('ZLK5u2HR7ww')
    expect(videoId(null)).toBeNull()
    expect(videoId('not a link')).toBeNull()
  })
  it('splits channel-style titles', () => {
    expect(splitTitle('Yesterday | XROSZ | Official Music Video | dir. Bryan Yalta')).toEqual([
      'Yesterday',
      'XROSZ · Official Music Video · dir. Bryan Yalta',
    ])
    expect(splitTitle('Plain')).toEqual(['Plain', ''])
  })
})
