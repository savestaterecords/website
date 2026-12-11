import { useEffect, useRef, useState } from 'react'
import type { Library } from './lib/library'
import { playWindow, type QueueItem, type Track } from './lib/types'
import { demoName, parseTitle } from './lib/title'

const VOLUME_KEY = 'demos.volume'

function readVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY))
    return localStorage.getItem(VOLUME_KEY) !== null && v >= 0 && v <= 1 ? v : 1
  } catch {
    return 1
  }
}

// iOS only lets an <audio> element play after a play() inside a user
// gesture. Decrypting first breaks that chain, so the first tap plays this
// short silent clip synchronously to unlock the element.
function silentWavUrl(): string {
  const samples = 800
  const buf = new ArrayBuffer(44 + samples * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + samples * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 8000, true)
  v.setUint32(28, 16000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, samples * 2, true)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}

export interface Player {
  current: QueueItem | null
  playing: boolean
  loading: boolean
  /** 0..1 while the current track downloads */
  progress: number
  error: boolean
  time: number
  duration: number
  volume: number
  playIndex: (i: number) => void
  /** Select a track without starting it; play starts it. */
  cue: (i: number) => void
  toggle: () => void
  next: () => void
  prev: () => void
  seek: (t: number) => void
  setVolume: (v: number) => void
}

/**
 * `variant` picks which file of a track plays (its vocal version or the plain one);
 * when it changes for the current track, playback switches over at the same spot.
 */
export function usePlayer(
  library: Library | null,
  queue: QueueItem[],
  artUrls: Map<string, string>,
  variant: (t: Track) => Track,
): Player {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const unlockedRef = useRef(false)
  const requestRef = useRef(0)
  const indexRef = useRef<number | null>(null)
  // Playback window of the current track (silence at the ends is skipped).
  const winRef = useRef({ start: 0, end: Infinity })
  const advancingRef = useRef(false)
  const cuedRef = useRef(false)
  const loadedIdRef = useRef<string | null>(null)
  const [index, setIndex] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(readVolume)

  const current = index === null ? null : (queue[index] ?? null)

  function audio(): HTMLAudioElement {
    if (!audioRef.current) {
      audioRef.current = new Audio()
      audioRef.current.preload = 'auto'
      audioRef.current.volume = volume
    }
    return audioRef.current
  }

  function load(i: number, fromGesture: boolean, opts: { offset?: number; autoplay?: boolean } = {}) {
    if (!library || i < 0 || i >= queue.length) return
    const el = audio()
    let unlocking = false
    if (fromGesture && !unlockedRef.current) {
      el.src = silentWavUrl()
      el.play().catch(() => {})
      unlockedRef.current = true
      unlocking = true
    }
    const item = queue[i]
    cuedRef.current = false
    const request = ++requestRef.current
    el.pause()
    // Drop the previous track's audio right away, so nothing (play button,
    // space bar, media keys) can resume it while the new one downloads.
    if (!unlocking) {
      el.removeAttribute('src')
      el.load()
    }
    indexRef.current = i
    setIndex(i)
    setLoading(true)
    setProgress(0)
    setError(false)
    setTime(0)
    const v = variant(item.track)
    const win = playWindow(v)
    winRef.current = { start: win.start, end: v.end ?? Infinity }
    advancingRef.current = false
    loadedIdRef.current = v.audio.id
    setDuration(win.length)
    setTime(opts.offset ?? 0)
    library
      .track(v.audio, [], (f) => request === requestRef.current && setProgress(f))
      .then(({ url }) => {
        if (request !== requestRef.current) return
        el.src = url
        return new Promise<void>((resolve) => {
          if (el.readyState >= 1) resolve()
          else el.addEventListener('loadedmetadata', () => resolve(), { once: true })
        })
      })
      .then(() => {
        if (request !== requestRef.current) return
        el.currentTime = win.start + Math.min(opts.offset ?? 0, win.length)
        if (opts.autoplay === false) return
        // Blocked autoplay, or a pause/skip during loading, leaves the track paused;
        // that isn't an error, the play button starts it.
        return el.play().catch((e: unknown) => {
          if (!(e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError'))) throw e
        })
      })
      .then(() => {
        if (request !== requestRef.current) return
        setLoading(false)
        // Warm the next track of the same album so auto-advance doesn't wait on a download.
        const nextItem = queue[i + 1]
        if (nextItem && nextItem.album === item.album) {
          library.track(variant(nextItem.track).audio, [v.audio.id]).catch(() => {})
        }
      })
      .catch(() => {
        if (request !== requestRef.current) return
        setLoading(false)
        setError(true)
      })
  }

  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })

  // Vocal on/off for the current track: switch files at the same position.
  const wantedId = current ? variant(current.track).audio.id : null
  useEffect(() => {
    if (!wantedId || !loadedIdRef.current || wantedId === loadedIdRef.current || index === null) return
    if (cuedRef.current) {
      loadedIdRef.current = wantedId
      setDuration(playWindow(variant(queue[index].track)).length)
      return
    }
    const el = audio()
    const offset = Math.max(0, el.currentTime - winRef.current.start)
    loadRef.current(index, true, { offset, autoplay: loading || !el.paused })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedId])

  useEffect(() => {
    const el = audio()
    const advance = () => {
      if (advancingRef.current) return
      advancingRef.current = true
      // Playback stays within one album/single: at its last track, stop.
      const i = indexRef.current
      if (i !== null && i + 1 < queue.length && queue[i + 1].album === queue[i].album) loadRef.current(i + 1, false)
      else el.pause()
    }
    const onTime = () => {
      const w = winRef.current
      if (el.currentTime >= w.end) advance()
      else setTime(Math.max(0, el.currentTime - w.start))
    }
    const onDuration = () => {
      const w = winRef.current
      if (w.end === Infinity && Number.isFinite(el.duration)) setDuration(el.duration - w.start)
    }
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    const onEnded = advance
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('durationchange', onDuration)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onEnded)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('durationchange', onDuration)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onEnded)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue])

  function cue(i: number) {
    const item = queue[i]
    if (!item || playing) return
    cuedRef.current = true
    indexRef.current = i
    setIndex(i)
    setTime(0)
    setDuration(playWindow(variant(item.track)).length)
    // fetch and decrypt it now, so pressing play starts at once (it still never autoplays)
    library?.track(variant(item.track).audio, []).catch(() => {})
  }

  function toggle() {
    const el = audio()
    if (cuedRef.current && index !== null) {
      load(index, true)
      return
    }
    if (index === null) {
      if (queue.length) load(0, true)
      return
    }
    if (loading) return // the new track starts on its own once it's ready
    if (error) {
      load(index, true)
      return
    }
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  function next() {
    if (index !== null && index + 1 < queue.length) load(index + 1, true)
  }

  function prev() {
    const el = audio()
    if (index === null) return
    if (el.currentTime - winRef.current.start > 3 || index === 0) {
      el.currentTime = winRef.current.start
      return
    }
    load(index - 1, true)
  }

  function seek(t: number) {
    const el = audio()
    if (!loading && Number.isFinite(t)) {
      el.currentTime = winRef.current.start + t
      advancingRef.current = false
      setTime(t)
    }
  }

  function setVolume(v: number) {
    audio().volume = v
    setVolumeState(v)
    try {
      localStorage.setItem(VOLUME_KEY, String(v))
    } catch {
      /* storage unavailable */
    }
  }

  // Lock screen / hardware media keys.
  const artUrl = current?.album.art ? artUrls.get(current.album.art.id) : undefined
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    ms.metadata = current
      ? new MediaMetadata({
          title: parseTitle(current.track.title).title,
          artist: current.artist.name,
          album: demoName(current.album.title).name,
          artwork: artUrl ? [{ src: artUrl, type: current.album.art!.mime }] : [],
        })
      : null
  }, [current, artUrl])

  const actions = { toggle, next, prev }
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  })
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    ms.setActionHandler('play', () => actionsRef.current.toggle())
    ms.setActionHandler('pause', () => actionsRef.current.toggle())
    ms.setActionHandler('nexttrack', () => actionsRef.current.next())
    ms.setActionHandler('previoustrack', () => actionsRef.current.prev())
  }, [])

  return {
    current,
    playing,
    loading,
    progress,
    error,
    time,
    duration,
    volume,
    playIndex: (i) => load(i, true),
    cue,
    toggle,
    next,
    prev,
    seek,
    setVolume,
  }
}
