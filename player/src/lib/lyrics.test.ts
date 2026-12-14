import { describe, expect, it } from 'vitest'
import { cleanText, creditLine, findLyric, slugify, toBlocks } from './lyrics'

const load = () => Promise.reject(new Error('unused'))
const all = [
  { artist: 'xrosz', release: 's01-yesterday', file: '03-enough', load },
  { artist: 'xrosz', release: 'd01-deliverance-demo', file: '02-enough', load },
  { artist: 'reset-memory', release: 'a02-yume', file: '01-dream-eater', load },
]

describe('lyrics', () => {
  it('slugs like the lyrics site', () => {
    expect(slugify('reset memory')).toBe('reset-memory')
    expect(slugify('Dream Eater')).toBe('dream-eater')
    expect(slugify("l'Cruxia")).toBe('lcruxia')
  })
  it('matches artist and title, preferring the album', () => {
    expect(findLyric('reset memory', 'Album 02', 'Dream Eater', all)?.file).toBe('01-dream-eater')
    expect(findLyric('XROSZ', 'Deliverance', 'Enough', all)?.release).toBe('d01-deliverance-demo')
    expect(findLyric('XROSZ', '_Debut', 'Enough', all)?.release).toBe('s01-yesterday')
    expect(findLyric('XROSZ', 'Deliverance', 'Nope', all)).toBeUndefined()
  })
  it('credits music and lyrics', () => {
    const mod = (composition: object) => ({ default: { head: { title: 'x', composition }, body: { lyrics: '' } } })
    expect(creditLine(mod({ lyrics: 'Dan', music: 'Rain', production: 'Rain' }))).toBe('Music by Rain · Lyrics by Dan')
    expect(creditLine(mod({ lyrics: 'rain', music: 'Rain' }))).toBe('Music and lyrics by Rain')
    expect(creditLine(mod({ music: ['june', 'rain'] }))).toBe('Music by june & rain')
    expect(creditLine(mod({}))).toBeNull()
  })
  it('cleans template-literal text', () => {
    expect(cleanText('\n        a b\n        c\n        \n\n\n        d\n        ')).toBe('a b\nc\n\nd')
    expect(toBlocks({ default: { head: { title: 'x' }, body: { lyrics: { original: ' x\n y ', english: 'no' } } } })).toEqual([
      { kind: 'lyrics', text: 'x\ny' },
    ])
  })
})
