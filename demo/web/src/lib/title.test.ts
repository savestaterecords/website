import { describe, expect, it } from 'vitest'
import { parseTitle, tagColors } from './title'

describe('parseTitle', () => {
  it('pulls bracketed tags out of the title', () => {
    expect(parseTitle('[out] hunt me down')).toEqual({ title: 'hunt me down', tags: ['out'] })
    expect(parseTitle('[out] [love this one] hunt me down')).toEqual({
      title: 'hunt me down',
      tags: ['love this one', 'out'],
    })
  })

  it('drops empty tags; parentheses work like brackets', () => {
    expect(parseTitle('[] l05 - sadboi')).toEqual({ title: 'l05 - sadboi', tags: [] })
    expect(parseTitle('() x ( )')).toEqual({ title: 'x', tags: [] })
    expect(parseTitle('dream eater (extremely demo)')).toEqual({ title: 'dream eater', tags: ['extremely demo'] })
    expect(parseTitle('[out] chiaroscuro (literally not started)')).toEqual({
      title: 'chiaroscuro',
      tags: ['literally not started', 'out'],
    })
  })

  it('handles tags anywhere and tag-only names', () => {
    expect(parseTitle('kill me [v2]')).toEqual({ title: 'kill me', tags: ['v2'] })
    expect(parseTitle('[open]')).toEqual({ title: 'open', tags: ['open'] })
  })
})

describe('tagColors', () => {
  it('is stable and case-insensitive, different tags differ', () => {
    expect(tagColors('out')).toEqual(tagColors('OUT'))
    expect(tagColors('out')).not.toEqual(tagColors('open'))
  })
})
