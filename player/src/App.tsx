import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Site, Source } from './source'
import { toQueue, type Manifest, type QueueItem, type Track } from './lib/types'
import { buildId3, downloadName } from './lib/id3'
import { demoName, parseTitle } from './lib/title'
import StatusBar from './components/StatusBar'
import NowPlaying from './components/NowPlaying'
import VideoTab from './components/VideoTab'
import { playlists, type Playlist } from './lib/youtube'
import { videoFor } from './lib/videos'
import type { Tab } from './components/Toolbar'
import { usePlayer } from './usePlayer'
import Toolbar from './components/Toolbar'
import AlbumGrid from './components/AlbumGrid'
import Mark from './components/Mark'
import { trackIds } from './lib/trackId'

type Status = { kind: 'nolink' } | { kind: 'loading' } | { kind: 'error'; badLink: boolean } | { kind: 'ready' }

export default function App({ site }: { site: Site }) {
  const { profile } = site
  // what the address opens (demo: the library secret); the site decides how addresses work
  const [key, setKey] = useState(() => site.read().open)
  const [status, setStatus] = useState<Status>(() => (key ? { kind: 'loading' } : { kind: 'nolink' }))
  const [library, setLibrary] = useState<Source | null>(null)
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [artUrls, setArtUrls] = useState<Map<string, string>>(new Map())
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const [ids, setIds] = useState<Map<string, string>>(new Map())
  const [focusIndex, setFocusIndex] = useState<number | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('library')
  const [query, setQuery] = useState('')
  const [videoSeen, setVideoSeen] = useState(false)
  const [wip, setWip] = useState<string[]>([])
  // YouTube playlists, for the library's video icons (the Video tab shares the same fetch)
  const [ytLists, setYtLists] = useState<Playlist[] | null>(null)
  useEffect(() => {
    playlists().then(setYtLists, () => {})
  }, [])
  const [videoRequest, setVideoRequest] = useState<{ id: string; n: number } | null>(null)
  if (tab === 'video' && !videoSeen) setVideoSeen(true)
  // each tab keeps its own scroll position in the shared main area
  const mainRef = useRef<HTMLElement>(null)
  const scrolls = useRef(new Map<Tab, number>())
  const switchTab = (next: Tab) => {
    if (mainRef.current) scrolls.current.set(tab, mainRef.current.scrollTop)
    setTab(next)
  }
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = scrolls.current.get(tab) ?? 0
  }, [tab])

  useEffect(() => {
    const onNav = () => setKey(site.read().open)
    window.addEventListener('hashchange', onNav)
    window.addEventListener('popstate', onNav)
    return () => {
      window.removeEventListener('hashchange', onNav)
      window.removeEventListener('popstate', onNav)
    }
  }, [site])

  useEffect(() => {
    if (!key) return
    let cancelled = false
    site
      .open(key)
      .then(async ({ source: library, manifest }: { source: Source; manifest: Manifest }) => {
        const q = toQueue(manifest)
        const idMap = await trackIds(q.map((it) => it.track.path))
        return { library, manifest, q, idMap }
      })
      .then(({ library, manifest, q, idMap }) => {
        if (cancelled) return
        const wanted = site.read().trackId
        const focus = wanted ? q.findIndex((it) => idMap.get(it.track.path) === wanted) : -1
        setLibrary(library)
        setQueue(q)
        setWip(manifest.wip ?? [])
        setIds(idMap)
        setFocusIndex(focus >= 0 ? focus : null)
        // a shared track link opens on Now Playing with that track cued (paused)
        if (focus >= 0) setTab('now-playing')
        setStatus({ kind: 'ready' })
        // Artwork is small; decrypt it all up front.
        const refs = manifest.artists.flatMap((a) => a.albums.flatMap((al) => (al.art ? [al.art] : [])))
        for (const ref of refs) {
          library
            .artwork(ref)
            .then(({ url }) => !cancelled && setArtUrls((m) => new Map(m).set(ref.id, url)))
            .catch(() => {})
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setStatus({ kind: 'error', badLink: site.badLink(e) })
      })
    return () => {
      cancelled = true
    }
  }, [key, site])

  // Tracks with a vocal version play without vocals by default; this holds the ones switched on.
  const [vocalsOn, setVocalsOn] = useState<Set<string>>(new Set())
  const variant = (t: Track): Track => (t.vocal && vocalsOn.has(t.path) ? t.vocal : t)
  function toggleVocals(path: string) {
    setVocalsOn((s) => {
      const n = new Set(s)
      if (n.has(path)) n.delete(path)
      else n.add(path)
      return n
    })
  }

  const player = usePlayer(library, queue, artUrls, variant)
  const pauseAudio = () => player.pause()
  function openVideo(id: string) {
    player.pause()
    setVideoRequest((r) => ({ id, n: (r?.n ?? 0) + 1 }))
    switchTab('video')
  }

  // A direct link cues its track: highlighted and ready, starts on play.
  const cue = player.cue
  useEffect(() => {
    if (focusIndex !== null) cue(focusIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex])

  // The address bar always points at the current track, so copying it shares that track.
  const currentPath = player.current?.track.path
  useEffect(() => {
    const id = currentPath && ids.get(currentPath)
    if (key && id) window.history.replaceState(null, '', site.trackPath(key, id))
  }, [currentPath, ids, key, site])

  function trackUrl(item: QueueItem): string {
    return `${window.location.origin}${site.trackPath(key ?? '', ids.get(item.track.path) ?? '')}`
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.code !== 'Space' || t?.closest('input, button, textarea, [contenteditable]')) return
      e.preventDefault()
      player.toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [player])

  async function download(item: QueueItem) {
    if (!library) return
    const path = item.track.path
    setDownloading((s) => new Set(s).add(path))
    try {
      const audio = await library.track(variant(item.track).audio)
      const withVocals = !!item.track.vocal && vocalsOn.has(path)
      const title = parseTitle(item.track.title).title + (withVocals ? ' (vocals)' : '')
      const cover = item.album.art ? await library.artwork(item.album.art).catch(() => null) : null
      const tag = buildId3({
        title,
        artist: item.artist.name,
        album: demoName(item.album.title).name,
        track: item.track.number,
        year: item.album.year,
        cover: cover && item.album.art ? { mime: item.album.art.mime, data: cover.bytes } : null,
      })
      const url = URL.createObjectURL(new Blob([tag, audio.bytes], { type: 'audio/mpeg' }))
      const a = document.createElement('a')
      a.href = url
      a.download = downloadName(item.artist.name, title)
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } finally {
      setDownloading((s) => {
        const n = new Set(s)
        n.delete(path)
        return n
      })
    }
  }

  return (
    <div className="app">
      <Toolbar
        player={player}
        artUrls={artUrls}
        disabled={status.kind !== 'ready' || queue.length === 0}
        tab={tab}
        onTab={switchTab}
        setlists={profile.setlists}
        query={query}
        onQuery={(q) => {
          setQuery(q)
          // results show in the library
          if (q && tab !== 'library') switchTab('library')
        }}
      />
      <main className="app-main" ref={mainRef}>
        {tab === 'now-playing' && (
          <NowPlaying
            current={player.current}
            playing={player.playing}
            queue={queue}
            artUrls={artUrls}
            variant={variant}
            onPlay={player.playIndex}
          />
        )}
        {/* mounted on first visit, then kept so a playing video carries on across tabs */}
        {videoSeen && (
          <div hidden={tab !== 'video'}>
            <VideoTab
              current={player.current}
              audioPlaying={player.playing}
              onVideoPlay={pauseAudio}
              wip={status.kind === 'ready' && profile.wip ? wip : null}
              request={videoRequest}
            />
          </div>
        )}
        {tab === 'setlists' && profile.setlists && (
          <div className="notice">
            <p>No content yet</p>
          </div>
        )}
        {/* the library stays mounted on other tabs so the open album and scroll survive */}
        {status.kind === 'ready' && queue.length > 0 && (
          <div hidden={tab !== 'library'}>
            <AlbumGrid
              queue={queue}
              artUrls={artUrls}
              currentIndex={player.current?.index ?? null}
              playing={player.playing}
              downloading={downloading}
              onPlay={player.playIndex}
              focusIndex={focusIndex}
              trackUrl={trackUrl}
              onDownload={profile.downloads === 'none' ? null : (item) => void download(item)}
              variant={variant}
              vocalsOn={vocalsOn}
              onToggleVocals={toggleVocals}
              onOpenChange={setOpenKey}
              query={query}
              videoFor={(item) => videoFor(item, ytLists)}
              onVideo={openVideo}
            />
          </div>
        )}
        {tab === 'library' && (status.kind !== 'ready' || queue.length === 0) ? (
          <div className="notice">
            <Mark className="notice-mark" />
            <p>
              {status.kind === 'nolink' && profile.text.noLink}
              {status.kind === 'loading' && 'Loading…'}
              {status.kind === 'error' && (status.badLink ? profile.text.badLink : 'Couldn’t load the library.')}
              {status.kind === 'ready' && 'No tracks.'}
            </p>
          </div>
        ) : null}
      </main>
      {tab !== 'now-playing' && status.kind === 'ready' && queue.length > 0 && (
        <StatusBar queue={queue} openKey={openKey} currentIndex={player.current?.index ?? null} />
      )}
    </div>
  )
}
