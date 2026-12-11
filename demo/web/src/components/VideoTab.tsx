import { useEffect, useRef, useState } from 'react'
import { videoFor } from '../lib/videos'
import { parseTitle } from '../lib/title'
import type { QueueItem } from '../lib/types'
import { VideoPlaceholderIcon } from './icons'
import {
  EMBED_ORIGIN,
  PLAYLISTS,
  embedUrl,
  playlists,
  splitTitle,
  videosById,
  videoId,
  type Playlist,
  type Video,
} from '../lib/youtube'

interface Props {
  current: QueueItem | null
  audioPlaying: boolean
  /** a video started: stop the demo audio */
  onVideoPlay: () => void
  /** work-in-progress links from the library (null: library not unlocked, so no WIP button) */
  wip: string[] | null
  /** a video to show, paused (from the library's video icons); n changes with every request */
  request: { id: string; n: number } | null
}

/**
 * Video tab: a large YouTube player (privacy-enhanced, never autoplays, so plays count as views)
 * and, under it, a button per playlist; the chosen playlist shows as one sideways row of videos,
 * so the tab fits the window without scrolling. Clicking a video loads it into the player.
 * The player starts on the current track's music video (from the lyrics site) when it has one;
 * otherwise it shows the no-video graphic until a video is picked.
 */
export default function VideoTab({ current, audioPlaying, onVideoPlay, wip, request }: Props) {
  const [lists, setLists] = useState<Playlist[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [group, setGroup] = useState<string | null>(null)
  // a pick holds until the track changes; then that track's own video (if any) takes over
  const [picked, setPicked] = useState<{ id: string; path: string | null } | null>(null)
  const [handled, setHandled] = useState(0)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const stripRef = useRef<HTMLOListElement>(null)
  const onPlayRef = useRef(onVideoPlay)
  useEffect(() => {
    onPlayRef.current = onVideoPlay
  })

  // WIP: the library's own list of unlisted cuts, looked up by id (titles, thumbnails)
  const [wipVideos, setWipVideos] = useState<{ key: string; videos: Video[] } | null>(null)
  const wipIds = (wip ?? []).map(videoId).filter((id): id is string => !!id)
  const wipKey = wipIds.join(',')
  useEffect(() => {
    if (!wipKey) return
    let live = true
    videosById(wipKey.split(',')).then(
      (videos) => live && setWipVideos({ key: wipKey, videos }),
      () => live && setWipVideos({ key: wipKey, videos: [] }),
    )
    return () => {
      live = false
    }
  }, [wipKey])

  useEffect(() => {
    let live = true
    playlists().then(
      (l) => live && setLists(l),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [])


  const forTrack = current ? videoFor(current, lists) : null
  // WIP last, and only for someone with the share link
  const groups: Playlist[] | null = lists
    ? [
        ...lists,
        ...(wip
          ? [{ id: 'wip', label: 'WIP', title: 'Work in progress', videos: wipVideos?.key === wipKey ? wipVideos.videos : [] }]
          : []),
      ]
    : null
  const all = groups?.flatMap((l) => l.videos) ?? []
  const path = current?.track.path ?? null
  // a video icon in the library was clicked: show that video, ready but paused (a start from
  // YouTube's own play button counts as a view; an autoplayed one doesn't)
  if (request && request.n !== handled) {
    setHandled(request.n)
    setPicked({ id: request.id, path })
    setGroup(null)
  }
  // nothing on show until a video is picked, unless the current track has its own
  const shown = (picked && (picked.path === path || !forTrack) ? picked.id : null) ?? forTrack ?? null
  const info = all.find((v) => v.id === shown)

  // Follow the player's state over postMessage (no YouTube script on this page): a playing
  // video pauses the demo audio, and demo audio starting pauses the video.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== EMBED_ORIGIN || e.source !== frameRef.current?.contentWindow) return
      try {
        const msg = JSON.parse(String(e.data)) as { event?: string; info?: { playerState?: number } }
        if (msg.event === 'infoDelivery' && msg.info?.playerState === 1) onPlayRef.current()
      } catch {
        /* not a player message */
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  useEffect(() => {
    if (audioPlaying) send(frameRef.current, 'pauseVideo')
  }, [audioPlaying])

  // a track's video that isn't in the playlists (yet): caption it with the track
  // a track's video that isn't in the playlists (yet): caption it with the track
  // a mouse wheel (up/down) scrolls the row sideways; trackpads already scroll it directly
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || strip.scrollWidth <= strip.clientWidth) return
      e.preventDefault()
      strip.scrollLeft += e.deltaY
    }
    strip.addEventListener('wheel', onWheel, { passive: false })
    return () => strip.removeEventListener('wheel', onWheel)
  })

  const [main, sub] = info
    ? splitTitle(info.title)
    : current && shown && shown === forTrack
      ? [parseTitle(current.track.title).title, current.artist.name]
      : ['', '']

  // the open playlist: the one picked, else the one holding the video on show, else the first
  const buttons = [...PLAYLISTS, ...(wip ? [{ id: 'wip', label: 'WIP' }] : [])]
  const holding = groups?.find((l) => l.videos.some((v) => v.id === shown))?.id
  const openId = group ?? holding ?? buttons[0].id
  const open = groups?.find((l) => l.id === openId)

  return (
    <section className="vt">
      <div className="vt-stage">
      <div className="vt-player">
        {shown ? (
          <iframe
            ref={frameRef}
            key={shown}
            src={embedUrl(shown)}
            title={main || 'Video'}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            onLoad={(e) => listen(e.currentTarget)}
          />
        ) : (
          <div className="art-placeholder video-placeholder">
            <VideoPlaceholderIcon />
          </div>
        )}
      </div>
      </div>

      {/* held at a fixed height so nothing moves as titles change */}
      <div className="vt-caption">
        <div className="vt-titles">
          <div className="vt-title">{main || '\u00a0'}</div>
          <div className="vt-sub">{sub || (failed ? 'Videos could not be loaded' : '\u00a0')}</div>
        </div>
      </div>

      <div className="vt-groups" role="tablist" aria-label="Playlists">
        {buttons.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={p.id === openId}
            className={`vt-group${p.id === openId ? ' vt-group-on' : ''}`}
            onClick={() => setGroup(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* one playlist at a time, scrolling sideways; the page itself never scrolls */}
      <ol className="vt-strip" key={openId} ref={stripRef}>
        {(open?.videos ?? []).map((v) => {
          const [t] = splitTitle(v.title)
          return (
            <li key={v.id}>
              <button className={`vt-card${v.id === shown ? ' vt-card-on' : ''}`} onClick={() => setPicked({ id: v.id, path })}>
                <img src={v.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <span className="vt-card-title">{t}</span>
              </button>
            </li>
          )
        })}
        {open && open.videos.length === 0 && (
          <li className="vt-strip-empty">
            <div className="art-placeholder video-placeholder">
              <VideoPlaceholderIcon />
            </div>
          </li>
        )}
      </ol>
    </section>
  )
}

function send(frame: HTMLIFrameElement | null, func: string) {
  frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), EMBED_ORIGIN)
}

/** Ask the embed to report its state (what YouTube's iframe API script does on load). */
function listen(frame: HTMLIFrameElement) {
  frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), EMBED_ORIGIN)
}
