import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { playWindow, type Album, type Artist, type QueueItem, type Track } from '../lib/types'
import { formatTime } from '../lib/format'
import { tintFromImage } from '../lib/tint'
import { demoName, parseTitle, tagColors } from '../lib/title'
import { TITLE_FONT, isArabic, useFontReady } from '../lib/useFontReady'
import { Name } from './Name'
import { withSlots } from '../lib/slots'
import { matches, terms } from '../lib/search'
import { albumKey } from '../lib/status'
import { CheckIcon, DownloadIcon, LinkIcon, PlayIcon, SpeakerIcon, VideoIcon } from './icons'

interface Props {
  queue: QueueItem[]
  artUrls: Map<string, string>
  currentIndex: number | null
  playing: boolean
  downloading: Set<string>
  onPlay: (index: number) => void
  /** null: no downloads on this site (the column stays, empty) */
  onDownload: ((item: QueueItem) => void) | null
  /** track opened by a direct link: its album starts open, the row is highlighted */
  focusIndex: number | null
  trackUrl: (item: QueueItem) => string
  /** which file of a track plays (vocal version or not) */
  variant: (t: Track) => Track
  vocalsOn: Set<string>
  onToggleVocals: (path: string) => void
  /** reports the open album (its key) for the status bar */
  onOpenChange: (key: string | null) => void
  /** search text: only albums with a matching track are shown */
  query: string
  /** the track's music video id, if it has one */
  videoFor: (item: QueueItem) => string | null
  onVideo: (id: string) => void
}

interface Group {
  key: string
  album: Album
  artist: Artist
  items: QueueItem[]
}

function groupByAlbum(queue: QueueItem[]): Group[] {
  const groups: Group[] = []
  for (const item of queue) {
    const last = groups[groups.length - 1]
    if (last && last.album === item.album) last.items.push(item)
    else
      groups.push({
        key: albumKey(item),
        album: item.album,
        artist: item.artist,
        items: [item],
      })
  }
  return groups
}

/** iTunes 12 Albums view: a grid of covers; clicking one opens its tracklist under that row. */
export default function AlbumGrid({
  queue,
  artUrls,
  currentIndex,
  playing,
  downloading,
  onPlay,
  onDownload,
  focusIndex,
  trackUrl,
  variant,
  vocalsOn,
  onToggleVocals,
  onOpenChange,
  query,
  videoFor,
  onVideo,
}: Props) {
  const words = terms(query)
  // Searching: albums with at least one matching track; `hits` marks those tracks, but only
  // where the match narrows an album down (a query naming the album or artist marks nothing).
  const all = groupByAlbum(queue)
  const groups = words.length ? all.filter((g) => g.items.some((it) => matches(it, words))) : all
  const hits = new Set<number>()
  for (const g of groups) {
    const found = words.length ? g.items.filter((it) => matches(it, words)) : []
    if (found.length < g.items.length) for (const it of found) hits.add(it.index)
  }
  const [openKey, setOpenKey] = useState<string | null>(() =>
    focusIndex === null ? null : (all.find((g) => g.items.some((it) => it.index === focusIndex))?.key ?? null),
  )
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => onOpenChange(openKey), [openKey, onOpenChange])

  async function shareLink(item: QueueItem) {
    const url = trackUrl(item)
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ url, title: parseTitle(item.track.title).title })
        return
      }
      await navigator.clipboard.writeText(url)
      setCopied(item.track.path)
      setTimeout(() => setCopied((p) => (p === item.track.path ? null : p)), 1500)
    } catch {
      /* share sheet dismissed or clipboard unavailable */
    }
  }
  const [columns, setColumns] = useState(1)
  const [notchX, setNotchX] = useState(0)
  const [tints, setTints] = useState<Map<string, string>>(new Map())
  const gridRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const tileRefs = useRef(new Map<string, HTMLButtonElement>())

  const openIndex = groups.findIndex((g) => g.key === openKey)
  const open = openIndex >= 0 ? groups[openIndex] : null
  const openTitle = demoName(open?.album.title ?? '')
  const titleReady = useFontReady(openTitle.name, openTitle.demo ? `italic ${TITLE_FONT}` : TITLE_FONT)
  const panelAfter = open ? Math.min(Math.floor(openIndex / columns) * columns + columns - 1, groups.length - 1) : -1
  const openArt = open?.album.art ? artUrls.get(open.album.art.id) : undefined

  // columns per row, as laid out by CSS grid auto-fill
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => setColumns(Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(grid)
    return () => ro.disconnect()
  }, [])

  // notch under the open tile
  useLayoutEffect(() => {
    if (!openKey) return
    const tile = tileRefs.current.get(openKey)
    const panel = panelRef.current
    if (tile && panel) setNotchX(tile.offsetLeft + tile.offsetWidth / 2 - panel.offsetLeft)
  }, [openKey, columns])

  useEffect(() => {
    if (!openKey) return
    const panel = panelRef.current
    const focused = panel?.querySelector('.ptrack-focus')
    if (focused) focused.scrollIntoView({ block: 'center', behavior: 'smooth' })
    else panel?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    // While another tab is showing, the library (hidden) keeps its open album.
    const hidden = () => !!gridRef.current?.closest('[hidden]')
    // (Escape in the search field clears the search instead)
    const onKey = (e: KeyboardEvent) =>
      e.key === 'Escape' && !hidden() && !(e.target as Element | null)?.closest?.('input') && setOpenKey(null)
    // Clicking anywhere outside the panel closes it. Tiles toggle themselves,
    // and the player bar stays usable without closing the album.
    const onPointer = (e: PointerEvent) => {
      if (!hidden() && !(e.target as Element | null)?.closest('.panel, .tile, .toolbar, .statusbar')) setOpenKey(null)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [openKey])

  useEffect(() => {
    if (!openArt || tints.has(openArt)) return
    let cancelled = false
    tintFromImage(openArt).then((t) => !cancelled && setTints((m) => new Map(m).set(openArt, t)))
    return () => {
      cancelled = true
    }
  }, [openArt, tints])

  return (
    <div className="albums" ref={gridRef}>
      {words.length > 0 && groups.length === 0 && <p className="albums-empty">No matches for “{query.trim()}”</p>}
      {groups.map((g, i) => {
        const art = g.album.art ? artUrls.get(g.album.art.id) : undefined
        const isOpen = g.key === openKey
        const hasCurrent = currentIndex !== null && g.items.some((it) => it.index === currentIndex)
        return [
          <button
            key={g.key}
            ref={(el) => {
              if (el) tileRefs.current.set(g.key, el)
              else tileRefs.current.delete(g.key)
            }}
            className={`tile${isOpen ? ' tile-open' : ''}`}
            onClick={() => setOpenKey(isOpen ? null : g.key)}
            aria-expanded={isOpen}
          >
            <span className="tile-art">
              {art ? <img src={art} alt="" /> : <span className="art-placeholder" />}
              {hasCurrent && (
                <span className="tile-badge">
                  <SpeakerIcon className={playing ? '' : 'state-paused'} />
                </span>
              )}
            </span>
            <Name className="tile-title" raw={g.album.title} />
            <span className="tile-artist">{g.artist.name}</span>
          </button>,
          i === panelAfter && open ? (
            <section
              key="panel"
              ref={panelRef}
              className="panel"
              style={
                {
                  '--panel-bg': (openArt && tints.get(openArt)) || 'hsl(0 0% 12%)',
                  '--notch-x': `${notchX}px`,
                } as CSSProperties
              }
            >
              <div className="panel-main">
                <header className="panel-head">
                  <div className="panel-titles">
                    <h2 className={`panel-title${isArabic(openTitle.name) ? ' title-tall' : ''}${titleReady ? '' : ' font-pending'}`}>
                      <Name raw={open.album.title} />
                    </h2>
                    <div className="panel-sub">
                      {open.artist.name}
                      {open.album.year ? ` • ${open.album.year}` : ''}
                    </div>
                  </div>
                  <button className="panel-play" onClick={() => onPlay(open.items[0].index)} aria-label="Play album">
                    <PlayIcon />
                  </button>
                  <button className="panel-close" onClick={() => setOpenKey(null)} aria-label="Close">
                    ×
                  </button>
                </header>
                <ol className="panel-tracks">
                  {withSlots(open.items, open.album.tracklist).map((item) => {
                    if ('slot' in item) {
                      return (
                        <li key={`slot-${item.slot}`} className="ptrack ptrack-slot">
                          <span className="ptrack-video" />
                          <span className="ptrack-num">{item.slot}</span>
                          {item.name && <Name className="ptrack-title" raw={item.name} />}
                        </li>
                      )
                    }
                    const isCurrent = item.index === currentIndex
                    const busy = downloading.has(item.track.path)
                    const { title, tags, demo } = parseTitle(item.track.title)
                    const video = videoFor(item)
                    return (
                      <li
                        key={item.track.path}
                        className={`ptrack${isCurrent ? ' ptrack-current' : ''}${item.index === focusIndex ? ' ptrack-focus' : ''}${hits.has(item.index) ? ' ptrack-hit' : ''}`}
                        onClick={() => onPlay(item.index)}
                      >
                        <span className="ptrack-video">
                          {video && (
                            <button
                              aria-label={`Watch the ${title} video`}
                              title="Watch the video"
                              onClick={(e) => {
                                e.stopPropagation()
                                onVideo(video)
                              }}
                            >
                              <VideoIcon />
                            </button>
                          )}
                        </span>
                        <span className="ptrack-num">
                          {isCurrent ? (
                            <SpeakerIcon className={playing ? '' : 'state-paused'} />
                          ) : (
                            (item.track.number ?? '')
                          )}
                        </span>
                        <span className={`ptrack-title${demo ? ' demo' : ''}`}>{title}</span>
                        <span className="ptrack-tags">
                          {item.track.vocal && (
                            <button
                              className={`vox${vocalsOn.has(item.track.path) ? ' vox-on' : ''}`}
                              aria-pressed={vocalsOn.has(item.track.path)}
                              aria-label="Vocals"
                              onClick={(e) => {
                                e.stopPropagation()
                                onToggleVocals(item.track.path)
                              }}
                            >
                              vox
                            </button>
                          )}
                          {tags.map((tag, i) => {
                            const c = tagColors(tag)
                            return (
                              <span key={i} className="tag" style={{ background: c.bg, color: c.fg }}>
                                {tag}
                              </span>
                            )
                          })}
                        </span>
                        <span className="ptrack-time">{formatTime(playWindow(variant(item.track)).length)}</span>
                        <button
                          className="dl-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            void shareLink(item)
                          }}
                          aria-label={`Link to ${title}`}
                        >
                          {copied === item.track.path ? <CheckIcon /> : <LinkIcon />}
                        </button>
                        {onDownload ? (
                          <button
                            className={`dl-btn${busy ? ' dl-busy' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              onDownload(item)
                            }}
                            disabled={busy}
                            aria-label={`Download ${title}`}
                          >
                            <DownloadIcon />
                          </button>
                        ) : (
                          <span />
                        )}
                      </li>
                    )
                  })}
                </ol>
              </div>
              <div className="panel-art">
                {openArt ? <img src={openArt} alt="" /> : <div className="art-placeholder" />}
              </div>
            </section>
          ) : null,
        ]
      })}
    </div>
  )
}
