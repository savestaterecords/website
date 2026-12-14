import type { Site } from '@savestate/player'
import { Library, NoLibraryError } from './lib/library'

// Share links carry the secret as the path (demo.savestate.fm/<secret>) because
// "#" links can't be sent in Instagram DMs. Unlike a #fragment, the path is
// sent to the host (Cloudflare Pages), so the host can see the secret; it was
// already trusted to serve the decrypting code. Old #<secret> links still work.
// A second path segment points at one track: /<secret>/<trackId>.
export const site: Site = {
  profile: {
    wip: true,
    setlists: true,
    downloads: 'original',
    text: {
      noLink: 'This page needs a share link.',
      badLink: 'This link doesn’t open a library.',
    },
  },
  read() {
    const segs = window.location.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const key = segs[0] ?? decodeURIComponent(window.location.hash.replace(/^#/, ''))
    return { open: key || null, trackId: segs[1] ?? null }
  },
  open: (key) => Library.open(key).then(({ library, manifest }) => ({ source: library, manifest })),
  badLink: (e) => e instanceof NoLibraryError || (e instanceof Error && /key|decrypt|operation/i.test(e.message + e.name)),
  trackPath: (key, id) => `/${encodeURIComponent(key)}/${id}`,
}
