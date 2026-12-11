// Lyrics site data (see vite.config.ts); shape of its src/types/Lyric.ts, only what Now Playing reads.
declare module 'virtual:lyrics' {
  type Text = string | { original: string; english?: string }
  type People = string | string[] | Text
  export interface LyricModule {
    default: {
      head: {
        title: Text
        private?: boolean
        /** music video link, e.g. "youtu.be/ZLK5u2HR7ww" */
        PV?: string | null
        composition?: { lyrics?: People; music?: People; production?: People }
      }
      body:
        | { lyrics: Text }
        | { blocks: { type: 'lyrics' | 'scripture' | 'feature'; artist?: string; text: Text }[] }
    }
  }
  export interface LyricEntry {
    artist: string
    release: string
    file: string
    /** the lyric's PV (music video link), read at build time */
    pv?: string
    load: () => Promise<LyricModule>
  }
  const entries: LyricEntry[]
  export default entries
}
