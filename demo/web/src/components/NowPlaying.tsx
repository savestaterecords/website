import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { formatTime } from '../lib/format'
import { creditLine, findLyric, toBlocks, type LyricBlock } from '../lib/lyrics'
import { withSlots } from '../lib/slots'
import { albumKey } from '../lib/status'
import { tintFromImage } from '../lib/tint'
import { demoName, parseTitle, tagColors } from '../lib/title'
import { playWindow, type QueueItem, type Track } from '../lib/types'
import { TITLE_FONT, isArabic, useFontReady } from '../lib/useFontReady'
import { SpeakerIcon } from './icons'
import Mark from './Mark'
import { Name } from './Name'

interface Props {
  current: QueueItem | null
  playing: boolean
  queue: QueueItem[]
  artUrls: Map<string, string>
  variant: (t: Track) => Track
  onPlay: (index: number) => void
}

/**
 * Now Playing tab, after iOS 27's Now Playing: the artwork as large as the page allows over a
 * full-bleed wash of itself; on the right, the track, the album's tracklist, and the lyrics.
 * Lyrics and credits come from the lyrics site's data when it has the song.
 */
export default function NowPlaying({ current, playing, queue, artUrls, variant, onPlay }: Props) {
  const art = current?.album.art ? artUrls.get(current.album.art.id) : undefined
  const [tint, setTint] = useState<{ url: string; color: string } | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const lyricsRef = useRef<HTMLDivElement>(null)
  const [lyric, setLyric] = useState<{ path: string; blocks: LyricBlock[]; credits: string | null } | null>(null)
  const heading = parseTitle(current?.track.title ?? '')
  const titleReady = useFontReady(heading.title, heading.demo ? `italic ${TITLE_FONT}` : TITLE_FONT)

  const entry = current
    ? findLyric(current.artist.name, demoName(current.album.title).name, parseTitle(current.track.title).title)
    : undefined
  useEffect(() => {
    if (!entry || !current) return
    let cancelled = false
    const path = current.track.path
    entry
      .load()
      .then((mod) => !cancelled && setLyric({ path, blocks: toBlocks(mod), credits: creditLine(mod) }))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [entry, current])

  useEffect(() => {
    if (!art) return
    let cancelled = false
    tintFromImage(art).then((color) => !cancelled && setTint({ url: art, color }))
    return () => {
      cancelled = true
    }
  }, [art])

  // keep the current track in view in the tracklist; new track, lyrics from the top
  useEffect(() => {
    // (scrolls the list only; scrollIntoView would also scroll the page on phones)
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>('.np-row-now')
    if (list && row) {
      const top = row.offsetTop
      const bottom = top + row.offsetHeight
      if (top < list.scrollTop) list.scrollTop = top - 4
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4
    }
    lyricsRef.current?.scrollTo({ top: 0 })
  }, [current?.index])

  if (!current) {
    return (
      <div className="notice">
        <Mark className="notice-mark" />
        <p>Nothing playing</p>
      </div>
    )
  }

  const { track, album, artist } = current
  const { title, tags, demo } = parseTitle(track.title)
  const siblings = queue.filter((it) => albumKey(it) === albumKey(current))
  const rows = withSlots(siblings, album.tracklist)
  const credits = entry && lyric?.path === track.path ? lyric.credits : null
  const color = (art && tint?.url === art && tint.color) || 'hsl(0 0% 12%)'
  // the lyrics site's text once loaded; the area stays (empty) when it has no lyric for this song
  const blocks: LyricBlock[] = entry && lyric?.path === track.path ? lyric.blocks : []

  return (
    <section className="np" style={{ '--np-tint': color } as CSSProperties}>
      {art && <div className="np-wash" style={{ backgroundImage: `url(${art})` }} aria-hidden="true" />}
      <div className="np-inner">
        <div className="np-art">{art ? <img src={art} alt="" /> : <div className="art-placeholder" />}</div>
        <div className="np-side">
          <div className="np-info">
            <h1 className={`np-title${demo ? ' demo' : ''}${isArabic(title) ? ' title-tall' : ''}${titleReady ? '' : ' font-pending'}`}>
              {title}
            </h1>
            <div className="np-sub">
              <span className="np-artist">{artist.name}</span>
              <span className="np-dash">–</span>
              <Name className="np-album" raw={album.title} />
              {album.year && <span className="np-year">{album.year}</span>}
            </div>
            {/* always present so the layout doesn't shift when a song has no credits */}
            <div className="np-credits">{credits ?? '\u00a0'}</div>
            {tags.length > 0 && (
              <div className="np-tags">
                {[...tags].reverse().map((tag, i) => {
                  const c = tagColors(tag)
                  return (
                    <span key={i} className="tag" style={{ background: c.bg, color: c.fg }}>
                      {tag}
                    </span>
                  )
                })}
              </div>
            )}
          </div>

          <ol className="np-list glass" ref={listRef}>
            {rows.map((r) => {
              if (!('track' in r)) {
                return (
                  <li key={`slot-${r.slot}`} className="np-row np-row-slot">
                    <span className="np-num">{r.slot}</span>
                    {r.name ? <Name className="np-name" raw={r.name} /> : <span className="np-name" />}
                    <span className="np-time" />
                  </li>
                )
              }
              const now = r.index === current.index
              const t = parseTitle(r.track.title)
              return (
                <li key={r.track.path}>
                  <button
                    className={`np-row${now ? ' np-row-now' : ''}`}
                    onClick={() => onPlay(r.index)}
                    aria-current={now ? 'true' : undefined}
                  >
                    <span className="np-num">
                      {now ? <SpeakerIcon className={playing ? '' : 'state-paused'} /> : (r.track.number ?? '')}
                    </span>
                    <span className={`np-name${t.demo ? ' demo' : ''}`}>{t.title}</span>
                    <span className="np-time">{formatTime(playWindow(variant(r.track)).length)}</span>
                  </button>
                </li>
              )
            })}
          </ol>

          <div className="np-lyrics" ref={lyricsRef}>
            {blocks.map((b, i) => (
              <p key={i} className={`np-lyric np-lyric-${b.kind}`}>
                {b.text}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
