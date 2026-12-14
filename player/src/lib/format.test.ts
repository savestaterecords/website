import { describe, expect, it } from 'vitest'
import { formatSpan } from './format'

describe('formatSpan', () => {
  it('picks the unit like iTunes', () => {
    expect(formatSpan(1)).toBe('1 second')
    expect(formatSpan(45)).toBe('45 seconds')
    expect(formatSpan(60)).toBe('1 minute')
    expect(formatSpan(52 * 60 + 10)).toBe('52 minutes')
    expect(formatSpan(3600)).toBe('1 hour')
    expect(formatSpan(6.2 * 3600)).toBe('6.2 hours')
    expect(formatSpan(86400)).toBe('1 day')
    expect(formatSpan(1.55 * 86400)).toBe('1.6 days')
  })
})
