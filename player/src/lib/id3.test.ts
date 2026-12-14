import { describe, expect, it } from 'vitest'
import { buildId3, downloadName } from './id3'

function frames(tag: Uint8Array): Map<string, Uint8Array> {
  const size = ((tag[6] << 21) | (tag[7] << 14) | (tag[8] << 7) | tag[9]) >>> 0
  expect(size).toBe(tag.length - 10)
  const out = new Map<string, Uint8Array>()
  let o = 10
  while (o < tag.length) {
    const id = String.fromCharCode(...tag.subarray(o, o + 4))
    const len = new DataView(tag.buffer, tag.byteOffset + o + 4, 4).getUint32(0)
    out.set(id, tag.subarray(o + 10, o + 10 + len))
    o += 10 + len
  }
  return out
}

function utf16(body: Uint8Array): string {
  expect([body[0], body[1], body[2]]).toEqual([1, 0xff, 0xfe])
  return new TextDecoder('utf-16le').decode(body.subarray(3))
}

describe('id3', () => {
  it('writes a parseable v2.3 tag', () => {
    const cover = new Uint8Array(300).fill(7)
    const tag = buildId3({
      title: 'Ame Tokei',
      artist: 'reset memory',
      album: 'Albüm',
      track: 3,
      year: 2027,
      cover: { mime: 'image/png', data: cover },
    })
    expect(String.fromCharCode(...tag.subarray(0, 3))).toBe('ID3')
    expect(tag[3]).toBe(3)
    const f = frames(tag)
    expect(utf16(f.get('TIT2')!)).toBe('Ame Tokei')
    expect(utf16(f.get('TPE1')!)).toBe('reset memory')
    expect(utf16(f.get('TALB')!)).toBe('Albüm')
    expect(utf16(f.get('TRCK')!)).toBe('3')
    expect(utf16(f.get('TYER')!)).toBe('2027')
    const apic = f.get('APIC')!
    expect(apic.subarray(apic.length - 300)).toEqual(cover)
  })

  it('omits optional frames', () => {
    const f = frames(buildId3({ title: 't', artist: 'a', album: 'b' }))
    expect([...f.keys()]).toEqual(['TIT2', 'TPE1', 'TALB'])
  })

  it('makes safe filenames', () => {
    expect(downloadName('XROSZ', 'Elegy')).toBe('XROSZ - Elegy.mp3')
    expect(downloadName('a/b', 'what?')).toBe('a_b - what_.mp3')
  })
})
