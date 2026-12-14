/**
 * The rules that differ between sites using the player. Each site passes one through its Site;
 * a new difference between the sites becomes a field here, not a check on which site this is.
 */
export interface Profile {
  /** The Video tab's WIP group, fed by the manifest's `wip` list. */
  wip: boolean
  /** The Setlists tab. */
  setlists: boolean
  /** Each track's download button: 'original' saves the stored file with ID3 tags and cover; 'none' leaves its column empty. */
  downloads: 'original' | 'none'
  /** Messages shown where the library would be. */
  text: {
    /** the address opens nothing */
    noLink: string
    /** the address opens something that isn't a library */
    badLink: string
  }
}
