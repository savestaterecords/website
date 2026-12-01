// Mirror of publisher/src/crypto.rs – see that file for the format.
//
//   header (32) = "SSD1" | chunk_size u32 BE | plaintext_len u64 BE | salt [16]
//   chunk i     = AES-256-GCM(plaintext chunk), nonce = 0x00*7 | i u32 BE | last, AAD = header
//   key         = HKDF-SHA256(secret, salt, info)
//
// The per-chunk functions exist so the planned service-worker streaming
// player can fetch + decrypt arbitrary byte ranges (see lib/audio.ts).

export const INFO_OBJECT = 'savestate-demos/v1/object'
export const INFO_MANIFEST = 'savestate-demos/v1/manifest'
const INFO_OBJECT_ID = 'savestate-demos/v1/object-id'

export const HEADER_LEN = 32
export const TAG_LEN = 16
const MAGIC = [0x53, 0x53, 0x44, 0x31] // "SSD1"

const utf8 = new TextEncoder()

export type Bytes = Uint8Array<ArrayBuffer>

export function base64urlDecode(text: string): Bytes {
  const b64 = text.trim().replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The library secret from the share URL, as a non-extractable HKDF key. */
export async function importSecret(text: string): Promise<CryptoKey> {
  let raw: Bytes
  try {
    raw = base64urlDecode(text)
  } catch {
    throw new Error('invalid library key')
  }
  if (raw.length !== 32) throw new Error('invalid library key')
  return crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey', 'deriveBits'])
}

/** Storage path of the manifest; matches Secret::manifest_key in Rust. */
export async function manifestPath(secret: CryptoKey): Promise<string> {
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8.encode(INFO_OBJECT_ID) },
    secret,
    256,
  )
  const hmacKey = await crypto.subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, utf8.encode('manifest:')))
  return `m/${hex(mac.subarray(0, 16))}`
}

export interface Header {
  raw: Bytes
  chunkSize: number
  plainLen: number
  chunks: number
  salt: Bytes
}

export function parseHeader(data: Uint8Array): Header {
  if (data.length < HEADER_LEN || MAGIC.some((b, i) => data[i] !== b)) {
    throw new Error('not an encrypted demos object')
  }
  const raw = data.slice(0, HEADER_LEN)
  const view = new DataView(raw.buffer)
  const chunkSize = view.getUint32(4)
  const plainLen = view.getUint32(8) * 2 ** 32 + view.getUint32(12)
  if (chunkSize === 0) throw new Error('invalid chunk size')
  const chunks = Math.max(1, Math.ceil(plainLen / chunkSize))
  return { raw, chunkSize, plainLen, chunks, salt: raw.slice(16, 32) }
}

/** Byte range [start, end) of chunk i's ciphertext within the object. */
export function chunkRange(h: Header, i: number): [number, number] {
  const start = HEADER_LEN + i * (h.chunkSize + TAG_LEN)
  const plain = i === h.chunks - 1 ? h.plainLen - i * h.chunkSize : h.chunkSize
  return [start, start + plain + TAG_LEN]
}

export function objectKey(secret: CryptoKey, h: Header, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: h.salt, info: utf8.encode(info) },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
}

export async function decryptChunk(key: CryptoKey, h: Header, i: number, ciphertext: Uint8Array): Promise<Bytes> {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setUint32(7, i)
  iv[11] = i === h.chunks - 1 ? 1 : 0
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: h.raw, tagLength: 128 },
    key,
    ciphertext as Bytes,
  )
  return new Uint8Array(pt)
}

/** Decrypts a complete object. Throws if anything was altered. */
export async function decryptObject(secret: CryptoKey, info: string, data: Uint8Array): Promise<Bytes> {
  const h = parseHeader(data)
  if (data.length !== chunkRange(h, h.chunks - 1)[1]) throw new Error('encrypted object has the wrong length')
  const key = await objectKey(secret, h, info)
  const out = new Uint8Array(h.plainLen)
  const parts = await Promise.all(
    Array.from({ length: h.chunks }, (_, i) => {
      const [s, e] = chunkRange(h, i)
      return decryptChunk(key, h, i, data.subarray(s, e))
    }),
  )
  parts.forEach((p, i) => out.set(p, i * h.chunkSize))
  return out
}
