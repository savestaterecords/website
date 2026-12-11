// Streaming player: answers the <audio> element's Range requests for /__stream/<object id>
// by fetching only the encrypted chunks that cover the range and decrypting them here.
// The page registers each object first (its URL, header and a non-extractable AES key,
// derived in the page; the library secret never reaches this worker). If this worker
// was stopped and restarted, it asks the page to register the object again.
//
// Object format (see src/lib/crypto.ts): header (32) | chunk i = AES-GCM(plain chunk) + 16-byte tag,
// nonce = 0x00*7 | i u32 BE | last flag, AAD = header.
//
// Built on its own to /sw.js (vite.config.ts), with no imports, so it runs as a classic worker.

declare const self: ServiceWorkerGlobalScope

const HEADER_LEN = 32
const TAG_LEN = 16
/** Chunks fetched per network request while streaming a range (64 KiB each). */
const CHUNKS_PER_FETCH = 16
/** Decrypted chunks kept for repeat requests (Safari re-reads small ranges often). */
const CACHE_CHUNKS = 256

interface Registered {
  url: string
  mime: string
  key: CryptoKey
  header: Uint8Array<ArrayBuffer>
  chunkSize: number
  plainLen: number
  chunks: number
}

const objects = new Map<string, Registered>()
const cache = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()

self.addEventListener('install', () => {
  void self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

type Registration = { type?: string; id?: string } & Partial<Omit<Registered, 'chunks'>>

/** Store a registration from the page; false if it isn't one. */
function register(msg: Registration | null): boolean {
  if (msg?.type !== 'register' || !msg.id || !msg.key || !msg.header || !msg.url || !msg.chunkSize) return false
  const plainLen = msg.plainLen ?? 0
  objects.set(msg.id, {
    url: msg.url,
    mime: msg.mime ?? 'audio/mpeg',
    key: msg.key,
    header: msg.header,
    chunkSize: msg.chunkSize,
    plainLen,
    chunks: Math.max(1, Math.ceil(plainLen / msg.chunkSize)),
  })
  return true
}

self.addEventListener('message', (event) => {
  if (register(event.data as Registration)) event.ports[0]?.postMessage('ok')
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  const m = /^\/__stream\/([0-9a-f]+)$/.exec(url.pathname)
  if (url.origin !== self.location.origin || !m) return
  event.respondWith(serve(m[1], event.request, event.clientId))
})

/** Ask the page that made the request (or any open page) to register the object again. */
async function reRegister(id: string, clientId: string): Promise<Registered | undefined> {
  const clients = clientId ? [await self.clients.get(clientId)] : await self.clients.matchAll({ type: 'window' })
  for (const client of clients) {
    if (!client) continue
    const channel = new MessageChannel()
    const answered = new Promise<boolean>((resolve) => {
      channel.port1.onmessage = (e) => resolve(register(e.data as Registration))
      setTimeout(() => resolve(false), 5000)
    })
    client.postMessage({ type: 'need', id }, [channel.port2])
    if (await answered) break
  }
  return objects.get(id)
}

function chunkRange(o: Registered, i: number): [number, number] {
  const start = HEADER_LEN + i * (o.chunkSize + TAG_LEN)
  const plain = i === o.chunks - 1 ? o.plainLen - i * o.chunkSize : o.chunkSize
  return [start, start + plain + TAG_LEN]
}

async function decryptChunk(o: Registered, i: number, ciphertext: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setUint32(7, i)
  iv[11] = i === o.chunks - 1 ? 1 : 0
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: o.header, tagLength: 128 }, o.key, ciphertext)
  return new Uint8Array(pt)
}

/** Fetch and decrypt chunks [first, last]; each one is cached on its own. */
function chunks(id: string, o: Registered, first: number, last: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>>[] {
  const missing: number[] = []
  for (let i = first; i <= last; i++) if (!cache.has(`${id}:${i}`)) missing.push(i)
  if (missing.length) {
    const from = missing[0]
    const to = missing[missing.length - 1]
    const [start] = chunkRange(o, from)
    const [, end] = chunkRange(o, to)
    const body = fetch(o.url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal }).then(async (res) => {
      if (res.status !== 206 && res.status !== 200) throw new Error(`HTTP ${res.status}`)
      const data = new Uint8Array(await res.arrayBuffer())
      // a 200 (server ignored Range) carries the whole object
      return res.status === 200 ? data.subarray(start, end) : data
    })
    for (let i = from; i <= to; i++) {
      const [s, e] = chunkRange(o, i)
      const p = body.then((data) => decryptChunk(o, i, data.slice(s - start, e - start)))
      p.catch(() => cache.delete(`${id}:${i}`))
      cache.set(`${id}:${i}`, p)
    }
    while (cache.size > CACHE_CHUNKS) cache.delete(cache.keys().next().value!)
  }
  const out: Promise<Uint8Array<ArrayBuffer>>[] = []
  for (let i = first; i <= last; i++) out.push(cache.get(`${id}:${i}`)!)
  return out
}

async function serve(id: string, request: Request, clientId: string): Promise<Response> {
  const o = objects.get(id) ?? (await reRegister(id, clientId))
  if (!o) return new Response('not registered', { status: 404 })
  const size = o.plainLen
  let start = 0
  let end = size - 1
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '')
  if (range) {
    if (range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(Number(range[2]), size - 1)
    } else if (range[2]) {
      start = Math.max(0, size - Number(range[2]))
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
  }

  const abort = new AbortController()
  let next = Math.floor(start / o.chunkSize)
  const lastChunk = Math.floor(end / o.chunkSize)
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next > lastChunk) {
        controller.close()
        return
      }
      const upto = Math.min(lastChunk, next + CHUNKS_PER_FETCH - 1)
      const parts = chunks(id, o, next, upto, abort.signal)
      for (let i = next; i <= upto; i++) {
        const plain = await parts[i - next]
        const base = i * o.chunkSize
        const from = Math.max(start - base, 0)
        const to = Math.min(end - base + 1, plain.length)
        controller.enqueue(plain.subarray(from, to))
      }
      next = upto + 1
    },
    cancel() {
      abort.abort()
    },
  })

  const headers = {
    'Content-Type': o.mime,
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  }
  if (!range) return new Response(body, { status: 200, headers })
  return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` } })
}
