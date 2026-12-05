import { INFO_MANIFEST, INFO_OBJECT, decryptObject, importSecret, manifestPath, type Bytes } from './crypto'
import type { Manifest, ObjRef } from './types'

const DATA_URL = String(import.meta.env.VITE_DATA_URL ?? '/__data').replace(/\/$/, '')

/** Decrypted tracks kept in memory for the session (never persisted). */
const AUDIO_CACHE_LIMIT = 8

export class NoLibraryError extends Error {}

async function fetchBytes(
  path: string,
  cache: RequestCache = 'default',
  onProgress?: (fraction: number) => void,
): Promise<Bytes> {
  const res = await fetch(`${DATA_URL}/${path}`, { cache })
  if (res.status === 404) throw new NoLibraryError(path)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const total = Number(res.headers.get('Content-Length'))
  if (!onProgress || !res.body || !total) return new Uint8Array(await res.arrayBuffer())
  const out = new Uint8Array(total)
  const reader = res.body.getReader()
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (got + value.length > total) throw new Error('response longer than Content-Length')
    out.set(value, got)
    got += value.length
    onProgress(got / total)
  }
  if (got !== total) throw new Error('response shorter than Content-Length')
  return out
}

interface Decoded {
  bytes: Bytes
  url: string
}

export class Library {
  private audio = new Map<string, Promise<Decoded>>()
  private art = new Map<string, Promise<Decoded>>()
  private secret: CryptoKey

  private constructor(secret: CryptoKey) {
    this.secret = secret
  }

  static async open(key: string): Promise<{ library: Library; manifest: Manifest }> {
    const secret = await importSecret(key)
    const library = new Library(secret)
    const data = await fetchBytes(await manifestPath(secret), 'no-cache')
    const json = await decryptObject(secret, INFO_MANIFEST, data)
    return { library, manifest: JSON.parse(new TextDecoder().decode(json)) as Manifest }
  }

  /** Download progress listener per object id (the latest caller wins). */
  private progress = new Map<string, (fraction: number) => void>()

  private load(ref: ObjRef): Promise<Decoded> {
    return fetchBytes(`o/${ref.id}`, 'default', (f) => this.progress.get(ref.id)?.(f))
      .then((data) => decryptObject(this.secret, INFO_OBJECT, data))
      .then((bytes) => ({ bytes, url: URL.createObjectURL(new Blob([bytes], { type: ref.mime })) }))
  }

  artwork(ref: ObjRef): Promise<Decoded> {
    let p = this.art.get(ref.id)
    if (!p) {
      p = this.load(ref)
      p.catch(() => this.art.delete(ref.id))
      this.art.set(ref.id, p)
    }
    return p
  }

  // v1: the whole MP3 is fetched and decrypted before playback starts.
  // TODO(streaming): replace with a service worker that answers <audio>
  // Range requests by fetching only the needed encrypted chunks
  // (crypto.ts chunkRange/decryptChunk) and decrypting them on the fly,
  // so playback starts immediately and seeking works without the full
  // download. The storage format is already chunked for this; no re-upload
  // will be needed.
  track(ref: ObjRef, keep: string[] = [], onProgress?: (fraction: number) => void): Promise<Decoded> {
    if (onProgress) this.progress.set(ref.id, onProgress)
    let p = this.audio.get(ref.id)
    if (p) {
      // refresh LRU position
      this.audio.delete(ref.id)
      this.audio.set(ref.id, p)
      return p
    }
    p = this.load(ref)
    p.catch(() => this.audio.delete(ref.id))
    this.audio.set(ref.id, p)
    for (const [id, entry] of this.audio) {
      if (this.audio.size <= AUDIO_CACHE_LIMIT) break
      if (id === ref.id || keep.includes(id)) continue
      this.audio.delete(id)
      entry.then((d) => URL.revokeObjectURL(d.url)).catch(() => {})
    }
    return p
  }
}
