// "[out] [love this one] hunt me down" -> title "hunt me down", tags ["love this one", "out"].
// [square] and (round) brackets anywhere in a track name become tags; empty ones are dropped.
// Tags are listed in reverse, so the first tag sits rightmost, next to the time.

export interface ParsedTitle {
  title: string
  tags: string[]
}

export function parseTitle(raw: string): ParsedTitle {
  const tags: string[] = []
  const rest = raw.replace(/\[([^\]]*)\]|\(([^)]*)\)/g, (_, square?: string, round?: string) => {
    const tag = (square ?? round ?? '').trim()
    if (tag) tags.push(tag)
    return ' '
  })
  const title = rest.replace(/\s+/g, ' ').trim()
  return { title: title || tags.join(' '), tags: tags.reverse() }
}

/** Stable colours per tag text (case-insensitive), no list to maintain. */
export function tagColors(tag: string): { bg: string; fg: string } {
  let h = 0x811c9dc5 // FNV-1a
  for (const ch of tag.trim().toLowerCase()) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const hue = h % 360
  return { bg: `hsl(${hue} 45% 24%)`, fg: `hsl(${hue} 80% 82%)` }
}
