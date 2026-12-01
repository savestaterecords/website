// Minimal ID3v2.3 writer. Tags are added at download time so the stored
// MP3s stay tag-free and metadata edits never force a re-encode.

export interface Tags {
  title: string
  artist: string
  album: string
  track?: number | null
  year?: number | null
  cover?: { mime: string; data: Uint8Array } | null
}

function u32be(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
}

function syncsafe(n: number): number[] {
  return [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]
}

function frame(id: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(10 + body.length)
  out.set([...id].map((c) => c.charCodeAt(0)), 0)
  out.set(u32be(body.length), 4)
  out.set(body, 10)
  return out
}

/** Text frame, UTF-16 with BOM (v2.3 has no UTF-8). */
function textFrame(id: string, text: string): Uint8Array {
  const body = new Uint8Array(3 + text.length * 2)
  body[0] = 0x01
  body[1] = 0xff
  body[2] = 0xfe
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    body[3 + i * 2] = c & 0xff
    body[4 + i * 2] = c >>> 8
  }
  return frame(id, body)
}

function apicFrame(mime: string, data: Uint8Array): Uint8Array {
  const m = [...mime].map((c) => c.charCodeAt(0) & 0xff)
  const body = new Uint8Array(1 + m.length + 1 + 1 + 1 + data.length)
  let o = 0
  body[o++] = 0x00 // latin-1
  body.set(m, o)
  o += m.length
  body[o++] = 0 // mime terminator
  body[o++] = 0x03 // front cover
  body[o++] = 0 // empty description
  body.set(data, o)
  return frame('APIC', body)
}

export function buildId3(tags: Tags): Uint8Array<ArrayBuffer> {
  const frames: Uint8Array[] = [
    textFrame('TIT2', tags.title),
    textFrame('TPE1', tags.artist),
    textFrame('TALB', tags.album),
  ]
  if (tags.track != null) frames.push(textFrame('TRCK', String(tags.track)))
  if (tags.year != null) frames.push(textFrame('TYER', String(tags.year)))
  if (tags.cover) frames.push(apicFrame(tags.cover.mime, tags.cover.data))

  const size = frames.reduce((n, f) => n + f.length, 0)
  const out = new Uint8Array(10 + size)
  out.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, ...syncsafe(size)], 0)
  let o = 10
  for (const f of frames) {
    out.set(f, o)
    o += f.length
  }
  return out
}

/** Filesystem-safe "Artist - Title.mp3". */
export function downloadName(artist: string, title: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  return `${clean(artist)} - ${clean(title)}.mp3`
}
