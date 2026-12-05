import { describe, expect, it } from 'vitest'
import { demoName, parseTitle, tagColors } from './title'

describe('parseTitle', () => {
  it('pulls bracketed tags out of the title', () => {
    expect(parseTitle('[out] hunt me down')).toEqual({ title: 'hunt me down', tags: ['out'], demo: false })
    expect(parseTitle('[out] [love this one] hunt me down')).toEqual({
      title: 'hunt me down',
      tags: ['love this one', 'out'],
      demo: false,
    })
  })

  it('drops empty tags; parentheses work like brackets', () => {
    expect(parseTitle('[] l05 - sadboi')).toEqual({ title: 'l05 - sadboi', tags: [], demo: false })
    expect(parseTitle('() x ( )')).toEqual({ title: 'x', tags: [], demo: false })
    expect(parseTitle('dream eater (extremely demo)')).toEqual({ title: 'dream eater', tags: ['extremely demo'], demo: false })
    expect(parseTitle('[out] chiaroscuro (literally not started)')).toEqual({
      title: 'chiaroscuro',
      tags: ['literally not started', 'out'],
      demo: false,
    })
  })

  it('handles tags anywhere and tag-only names', () => {
    expect(parseTitle('kill me [v2]')).toEqual({ title: 'kill me', tags: ['v2'], demo: false })
    expect(parseTitle('[open]')).toEqual({ title: 'open', tags: ['open'], demo: false })
  })
})

describe('demo names', () => {
  it('a leading underscore marks a demo name and is not shown', () => {
    expect(parseTitle('_Panal Canama')).toEqual({ title: 'Panal Canama', tags: [], demo: true })
    expect(parseTitle('[out] _hunt me down')).toEqual({ title: 'hunt me down', tags: ['out'], demo: true })
    expect(parseTitle('Reverie_ftGrex')).toEqual({ title: 'Reverie_ftGrex', tags: [], demo: false })
    expect(demoName('_Debut')).toEqual({ name: 'Debut', demo: true })
    expect(demoName('[_lllll_]')).toEqual({ name: '[_lllll_]', demo: false })
  })
})

describe('tagColors', () => {
  it('is stable and case-insensitive, different tags differ', () => {
    expect(tagColors('out')).toEqual(tagColors('OUT'))
    expect(tagColors('out')).not.toEqual(tagColors('open'))
  })
})
