import { describe, expect, it } from 'vitest'
import vector from './crypto.test-vector.json'
import { INFO_MANIFEST, INFO_OBJECT, decryptObject, importSecret, manifestPath } from './crypto'

// The vector is produced by the Rust publisher:
//   cd publisher && cargo test write_web_test_vector -- --ignored

function fromHex(h: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(h.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16)
  return out
}

async function sha256(b: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b))
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('')
}

describe('crypto compatibility with the Rust publisher', () => {
  it('decrypts a multi-chunk object', async () => {
    const secret = await importSecret(vector.secret)
    const pt = await decryptObject(secret, INFO_OBJECT, fromHex(vector.object_hex))
    expect(pt.length).toBe(vector.plaintext_len)
    expect(await sha256(pt)).toBe(vector.plaintext_sha256)
  })

  it('decrypts a manifest', async () => {
    const secret = await importSecret(vector.secret)
    const pt = await decryptObject(secret, INFO_MANIFEST, fromHex(vector.manifest_hex))
    expect(new TextDecoder().decode(pt)).toBe(vector.manifest_plaintext)
  })

  it('derives the same manifest path', async () => {
    expect(await manifestPath(await importSecret(vector.secret))).toBe(vector.manifest_key)
  })

  it('rejects tampering, wrong purpose and wrong key', async () => {
    const secret = await importSecret(vector.secret)
    const data = fromHex(vector.object_hex)
    const tampered = data.slice()
    tampered[100] ^= 1
    await expect(decryptObject(secret, INFO_OBJECT, tampered)).rejects.toThrow()
    await expect(decryptObject(secret, INFO_MANIFEST, data)).rejects.toThrow()
    const other = await importSecret('A'.repeat(43))
    await expect(decryptObject(other, INFO_OBJECT, data)).rejects.toThrow()
    await expect(decryptObject(secret, INFO_OBJECT, data.slice(0, data.length - 1))).rejects.toThrow()
  })

  it('rejects malformed secrets', async () => {
    await expect(importSecret('short')).rejects.toThrow()
    await expect(importSecret('')).rejects.toThrow()
  })
})
