import type { Manifest, ObjRef } from './lib/types'
import type { Profile } from './profile'

/** An object's bytes, plus an object URL for them. */
export interface Decoded {
  bytes: Uint8Array<ArrayBuffer>
  url: string
}

/** Where a site's audio and artwork come from (demo: encrypted R2 objects). */
export interface Source {
  /** A URL the <audio> element can play while the track loads, or null to play track() instead. */
  stream(ref: ObjRef): Promise<string | null>
  /** The whole track: for downloads, and playback where streaming isn't available. `keep`: ids not to evict. */
  track(ref: ObjRef, keep?: string[], onProgress?: (fraction: number) => void): Promise<Decoded>
  artwork(ref: ObjRef): Promise<Decoded>
}

/** What a site plugs into the engine: how its addresses work and how a library opens. */
export interface Site {
  /** What this site shows and allows. */
  profile: Profile
  /** Reads the address bar: what to open (null shows the no-link state) and which track it points at. */
  read(): { open: string | null; trackId: string | null }
  open(what: string): Promise<{ source: Source; manifest: Manifest }>
  /** Whether a failed open means the link itself is bad (rather than, say, the network). */
  badLink(error: unknown): boolean
  /** The path that points at one track, e.g. "/<secret>/<trackId>". */
  trackPath(what: string, trackId: string): string
}
