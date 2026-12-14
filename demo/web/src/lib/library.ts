import {
  HEADER_LEN,
  INFO_MANIFEST,
  INFO_OBJECT,
  decryptObject,
  importSecret,
  manifestPath,
  objectKey,
  parseHeader,
  type Bytes,
} from './crypto'
import type { Decoded, Manifest, ObjRef, Source } from '@savestate/player'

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

/**
 * The streaming service worker (sw/sw.ts), once it controls this page; null where service
 * workers aren't available (then tracks are downloaded whole, as before).
 */
const streamWorker: Promise<ServiceWorker | null> = Promise.race([
  setUpStreamWorker(),
  // a browser that never settles registration (blocked, private mode) just downloads whole tracks
  new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
])

async function setUpStreamWorker(): Promise<ServiceWorker | null> {
  if (!('serviceWorker' in navigator)) return null
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller
    // first visit: the worker claims this page as it activates
    return await new Promise<ServiceWorker | null>((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(navigator.serviceWorker.controller), {
        once: true,
      })
      setTimeout(() => resolve(navigator.serviceWorker.controller), 3000)
    })
  } catch {
    return null
  }
}

/** The encrypted library: objects are decrypted in the page, or streamed through the service worker. */
export class Library implements Source {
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

  /** Objects registered with the streaming worker: id -> what it needs to decrypt them. */
  private streams = new Map<string, Promise<Record<string, unknown>>>()
  private listening = false

  /**
   * A URL the <audio> element can play while the track downloads, or null when streaming
   * isn't available (play the result of track() instead). Only the 32-byte header is
   * fetched here; the worker fetches and decrypts the rest as the element asks for it.
   */
  async stream(ref: ObjRef): Promise<string | null> {
    const worker = await streamWorker
    if (!worker) return null
    if (!this.listening) {
      this.listening = true
      // the worker was restarted and lost its registrations: register again on request
      navigator.serviceWorker.addEventListener('message', (e) => {
        const msg = e.data as { type?: string; id?: string }
        const reg = msg?.type === 'need' && msg.id ? this.streams.get(msg.id) : undefined
        if (!reg) return e.ports[0]?.postMessage(null)
        // the registration goes back on the worker's own reply channel
        reg.then((m) => e.ports[0]?.postMessage(m)).catch(() => e.ports[0]?.postMessage(null))
      })
    }
    let reg = this.streams.get(ref.id)
    if (!reg) {
      const url = `${new URL(DATA_URL, location.href).href}/o/${ref.id}`
      reg = fetch(url, { headers: { Range: `bytes=0-${HEADER_LEN - 1}` } })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const h = parseHeader(new Uint8Array(await res.arrayBuffer()).subarray(0, HEADER_LEN))
          const key = await objectKey(this.secret, h, INFO_OBJECT)
          return { type: 'register', id: ref.id, url, mime: ref.mime, key, header: h.raw, chunkSize: h.chunkSize, plainLen: h.plainLen }
        })
      reg.catch(() => this.streams.delete(ref.id))
      this.streams.set(ref.id, reg)
    }
    const message = await reg
    await new Promise<void>((resolve, reject) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => resolve()
      setTimeout(() => reject(new Error('streaming worker did not answer')), 5000)
      ;(navigator.serviceWorker.controller ?? worker).postMessage(message, [channel.port2])
    })
    return `/__stream/${ref.id}`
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

  /** The whole track, downloaded and decrypted: for downloads, and for playback where streaming isn't available. */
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
