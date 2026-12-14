# @savestate/player

The player engine shared by demo.savestate.fm (`demo/web`) and play.savestate.fm (`play/web`, upcoming).
Each site is a thin shell: it supplies a `Site` (how its URLs work and where its audio comes from,
see `src/source.ts`) and calls `mount(site)`. Everything else (library grid, Now Playing, Video tab,
search, playback, styles, fonts) lives here, so a change here reaches both sites.

Consumed as TypeScript source through npm workspaces (no build step): run `npm install` at the repo root.

- `@savestate/player`: `mount`, `App`, the `Site` / `Source` interfaces, manifest types
- `@savestate/player/vite`: the `virtual:lyrics` plugin (reads `lyrics/src/data/lyrics`)

```zsh
npm test -w @savestate/player
npm run typecheck -w @savestate/player
npm run lint -w @savestate/player
```
