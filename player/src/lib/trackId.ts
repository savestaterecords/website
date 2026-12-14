// Short, stable id per track for direct links (demo: demo.savestate.fm/<secret>/<id>).
// Derived from the track's path, so swapping in a new take keeps the link;
// renaming the file changes it.

export async function trackIds(paths: string[]): Promise<Map<string, string>> {
  const enc = new TextEncoder()
  const out = new Map<string, string>()
  await Promise.all(
    paths.map(async (p) => {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`track:${p}`)))
      const b64 = btoa(String.fromCharCode(...d.subarray(0, 8)))
      out.set(p, b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 10))
    }),
  )
  return out
}
