// Mirror of publisher/src/manifest.rs. The manifest arrives already in display order.

export interface ObjRef {
  id: string
  mime: string
  size: number
  sha256: string
}

export interface Track {
  path: string
  number: number | null
  title: string
  duration: number
  /** playback window skipping leading/trailing silence (absent = whole file) */
  start?: number | null
  end?: number | null
  wav_sha256: string
  audio: ObjRef
  /** the same song with vocals ("vNN-" file), when there is one */
  vocal?: Track | null
}

export interface Album {
  dir: string | null
  title: string
  year: number | null
  release_order: number | null
  art: ObjRef | null
  /** track names by position, for numbers that have no audio yet */
  tracklist?: string[]
  tracks: Track[]
}

export interface Artist {
  dir: string | null
  name: string
  albums: Album[]
}

export interface Manifest {
  version: number
  artists: Artist[]
  /** work-in-progress video links (unlisted YouTube cuts), from the library's wip.txt */
  wip?: string[]
}

/** Where playback starts/stops inside the file, and the resulting length. */
export function playWindow(t: Track): { start: number; end: number; length: number } {
  const start = t.start ?? 0
  const end = t.end ?? t.duration
  return { start, end, length: Math.max(0, end - start) }
}

/** A track with its context, in library (= playback) order. */
export interface QueueItem {
  index: number
  track: Track
  album: Album
  artist: Artist
}

export function toQueue(m: Manifest): QueueItem[] {
  const out: QueueItem[] = []
  for (const artist of m.artists)
    for (const album of artist.albums)
      for (const track of album.tracks) out.push({ index: out.length, track, album, artist })
  return out
}
