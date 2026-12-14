import { describe, expect, it } from 'vitest'
import { trackIds } from './trackId'

describe('trackIds', () => {
  it('is stable, short, url-safe and distinct', async () => {
    const a = await trackIds(['XROSZ/Album 01/08-EvaporatedAss.wav', 'reset memory/夢/05-life everlasting.wav'])
    const b = await trackIds(['XROSZ/Album 01/08-EvaporatedAss.wav'])
    const id = a.get('XROSZ/Album 01/08-EvaporatedAss.wav')!
    expect(id).toBe(b.get('XROSZ/Album 01/08-EvaporatedAss.wav'))
    expect(id).toMatch(/^[A-Za-z0-9_-]{10}$/)
    expect(new Set(a.values()).size).toBe(2)
  })
})
