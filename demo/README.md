# Save State Demos – demo.savestate.fm

A private, encrypted mirror of the local demos folder. You put WAVs in folders and run `demos`. Collaborators open one permanent link.

```
demo/
├── publisher/      Rust CLI `demos`: scan → MP3 → encrypt → upload
├── web/            Vite + React TSX player (iTunes 12 Songs view)
├── cloudflare/     R2 CORS rules
├── scripts/        sample library + local test environment
├── temp/           local test library (gitignored)
├── .dev/           local test config, secret, cache, fake bucket (gitignored)
└── ref/            spec (gitignored)
```

## How it works

- **Share URL:** `https://demo.savestate.fm/<secret>`. The secret is 32 random bytes in base64url (letters, digits, `-`, `_`). It goes in the path rather than a `#fragment` because `#` links can't be sent in Instagram DMs. The trade-off: the path reaches Cloudflare Pages on page load, so Cloudflare (which already serves the decrypting code) can see the secret in its request data. It still never reaches R2: `no-referrer` keeps it out of data requests. Old `/#<secret>` links still open.
- **Encryption:** everything stored (MP3s, covers, manifest) is encrypted with AES-256-GCM before upload. Each object gets its own key, derived with HKDF-SHA256 from the secret and a random 16-byte salt. Objects are split into 64 KiB chunks, with nonce = chunk index + final-chunk flag, and the header is authenticated. The format is documented in `publisher/src/crypto.rs` and mirrored in `web/src/lib/crypto.ts`.
- **Storage names:** objects are stored as `o/<HMAC(secret, content hash)>` and the manifest as `m/<HMAC(secret, "manifest")>`. No names, titles or paths appear in the bucket.
- **Update order:** a publish uploads new objects first, then replaces the manifest in one PUT, then deletes objects nothing references any more. The site never points at a missing or half-uploaded file.
- **Access split:** the bucket is publicly readable, but it only holds ciphertext under opaque names, and R2 public buckets can't be listed. Writing needs the R2 S3 key, which exists only on your machine. The share secret grants no write access.
- **No third-party origins:** fonts are self-hosted and `web/public/_headers` sets a strict CSP and `no-referrer`. Any outside script could read the secret from the URL.

## Library layout

```
<library_root>/
  <artist>/<album>/            nn-title.wav, .album.toml, cover.jpg|png
  <artist>/misc/*.wav          artist's loose demos → album "Misc"
  misc/*.wav                   no artist → "Unknown Artist" / "Misc"
```

Artists sort alphabetically (case-insensitive), with "Unknown Artist" last.

`.album.toml` fields, all optional: `title`, `release_order`, `year`, and `tracklist` (track names by position, e.g. `tracklist = ["Deliverance", "Enough"]`; numbers without audio show as named placeholders). Accepted track prefixes are `01-`, `01 `, `01. `, `1 - ` and `01_`. Unnumbered tracks sort after numbered ones, alphabetically.

A leading underscore marks a demo (working) name: `05- _Panda.wav`, `title = "_Debut"`, or `"_Shklarp"` in a tracklist. The site shows it in italics without the underscore, and downloads and media controls drop the underscore. Sorting ignores it.

Everything else is ignored: subfolders inside albums (stems), other formats, dotfiles and `._*` files, and WAVs outside the layout. `.artist.toml` is reserved but nothing reads it yet.

## Commands

| | upload new | replace changed | delete remote-only |
|---|---|---|---|
| `demos` / `demos publish` | ✓ | ✓ | – |
| `demos prune` | – | – | ✓ |
| `demos sync` | ✓ | ✓ | ✓ |

Flags: `-n/--dry-run` prints the plan only. `-y/--yes` skips the deletion prompt (needed when stdin isn't a terminal).
Other commands: `demos init` creates the config and secret (never overwrites the secret). `demos url` prints the share URL.

Playback skips silence at the start and end of each track: the publisher detects it once (ffmpeg `silencedetect`, below -50 dB for 0.5 s or more, cached) and stores start/end points in the manifest. Downloads stay the complete, untrimmed file. Thresholds are the constants at the top of `publisher/src/media.rs`; bump `TRIM_PROFILE` after changing them so cached points are recomputed.

Vocal versions: a file `vNN-<title>.wav` (or `NN-vMM- <title>.wav`) in an album is the vocal version of that album's track `NN`/`MM`. The site shows one track with a "vox" switch (off by default) instead of two tracks. Both files keep their own paths, so either can be replaced on its own (`05.wav` replaces the plain one). A `vNN` file with no track `NN` stays a normal track.

Playback stays within an album or single: at its last track it stops instead of running into the next one.

Each track's identity is its path, so a rename is a delete plus an add. An unchanged WAV is never transcoded again. Hashes are cached by size and mtime, and MP3s by WAV hash. Changes to covers or TOML never re-encode audio. ID3 tags (title, artist, album, track, year, cover) are written by the browser at download time, so the stored MP3s carry no tags.

If the library root is missing (drive unmounted), the command fails instead of treating it as an empty library. A manifest that exists but won't decrypt also stops the run.

## Outbox mode (sending only what changed)

With `outbox = true` in config.toml, `library_root` is a drop folder that holds only what you are sending, not the whole library:

- `<artist>/<album>/05.wav` replaces track 05 of that album on the site and keeps its title. A full name (`05-life everlasting.wav`) works too and must match the site's path exactly.
- New tracks and new albums are added as usual.
- A folder holding only `cover.jpg`/`cover.png` replaces that album's art (no audio is touched).
- Albums without `.album.toml` or a cover keep the site's metadata and art. An `.album.toml` changes only the fields it sets.
- Only `demos publish` runs; `prune` and `sync` refuse, since they would delete everything not in the folder.
- `demos ls` prints the site's track paths, to see what's there and how it's named.
- `demos mv '<old path>' '<new path>' [<old> <new> …]` moves tracks on the site to a new number, name or album without re-uploading (e.g. `03-Downfall.wav` to `04-Downfall.wav`). An album folder moves the same way (`demos mv 'XROSZ/Album 01' 'XROSZ/_Debut'`), keeping its cover, year, order and tracklist. Several pairs go in one manifest write. Rename the outbox copy too if there is one, or the next publish adds the old name back.
- A folder holding only `.album.toml` updates the album fields it sets (title, year, order, tracklist).
- `demos rm '<path>' …` removes specific tracks from the site (paths as `demos ls` prints them); works in outbox mode too. Remove the files from the outbox as well, or the next publish adds them back.

The studio machine (Windows 10, WSL) uses this with `library_root = "/mnt/k/Demos_Export"`.

## Test the whole thing locally

Requires the Rust toolchain, Node 22+ and ffmpeg (`brew install rust node ffmpeg`).

```zsh
cd ~/Documents/WebDev/savestate/demo
scripts/sample-library.sh          # placeholder tones + covers in temp/
scripts/dev-init.sh                # .dev/config.toml + .dev/secret; prints the local share URL
scripts/demos-dev                  # publish temp/ → .dev/remote
cd web && npm install && npm run dev
# open the URL from `scripts/demos-dev url`
```

The Vite dev server serves `.dev/remote` at `/__data` (with Range support), standing in for R2.

Tests:

```zsh
cd publisher && cargo test                  # scanner, ordering, change detection, publish/prune/sync, crypto
cargo test -- --ignored                     # + real ffmpeg check, rewrites the web test vector
cd ../web && npm test                       # browser crypto vs the Rust vector, ID3 writer
```

## Production setup (macOS, zsh)

### 1. Install the publisher

```zsh
cargo install --path ~/Documents/WebDev/savestate/demo/publisher   # → ~/.cargo/bin/demos
demos init        # creates ~/.config/demos/{config.toml,secret}
```

Edit `~/.config/demos/config.toml`:

```toml
library_root = "/Users/Ryan/Documents/WebDev/savestate/demo/temp"   # later: the audio drive's demos folder
site_url = "https://demo.savestate.fm"
remote = "r2"
[r2]
account_id = "<cloudflare account id>"
bucket = "savestate-demos"
```

`cache_dir` defaults to `~/.config/demos/cache`. Set `DEMOS_HOME` to use a different config directory.

### 2. Safeguard the secret

`~/.config/demos/secret` is created with mode 0600. Store `demos url` in your password manager.

- Losing the secret means the library can't be read or updated. You'd need a new secret and a full re-publish, which also gives a new link.
- Leaking it gives read access to everything, which is the same as sharing the link.
- To revoke access, move the old secret aside, run `demos init` and then `demos sync -y`, and send out the new URL. Old objects are unreadable under the new key, and the old manifest is orphaned (delete it in R2, or empty the bucket first).

### 3. Cloudflare (DNS for savestate.fm must be on Cloudflare)

```zsh
npm i -g wrangler && wrangler login

wrangler r2 bucket create savestate-demos
wrangler r2 bucket cors set savestate-demos --file cloudflare/r2-cors.json
wrangler r2 bucket domain add savestate-demos --domain demo-data.savestate.fm --zone-id <savestate.fm zone id>
```

R2 S3 credentials: **Dashboard → R2 → Manage API tokens → Create API token**, with "Object Read & Write" scoped to `savestate-demos`. Wrangler can't create S3 keys. Save the key to `~/.config/demos/credentials.toml`:

```zsh
umask 077 && cat > ~/.config/demos/credentials.toml <<'EOF'
access_key_id = "…"
secret_access_key = "…"
EOF
```

Alternatively, set `DEMOS_R2_ACCESS_KEY_ID` and `DEMOS_R2_SECRET_ACCESS_KEY` as environment variables.

### 4. Deploy the site

```zsh
cd web
npm run build                                   # uses .env.production → https://demo-data.savestate.fm
wrangler pages project create savestate-demo --production-branch main
wrangler pages deploy dist --project-name savestate-demo
```

Attach `demo.savestate.fm`. Wrangler has no command for this, but the API does it (the token needs Pages:Edit):

```zsh
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/pages/projects/savestate-demo/domains" \
  -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"demo.savestate.fm"}'
```

You can also attach it in the dashboard: Pages → savestate-demo → Custom domains.

If the data domain changes, update `web/.env.production`, `web/public/_headers` (`connect-src`) and `cloudflare/r2-cors.json`.

### 5. Initialize the library

```zsh
demos -n          # check the plan
demos             # publish
demos url         # share this
```

## Streaming playback

Tracks play while they download. A service worker (`web/sw/sw.ts`, built to `/sw.js`) answers the `<audio>` element's Range requests for `/__stream/<object id>`: it fetches only the encrypted 64 KiB chunks covering the range from R2 and decrypts them as they arrive, so playback starts at once and seeking jumps straight to the right chunks. The page derives each track's AES key and hands it to the worker (the library secret stays in the page); if the browser restarts the worker, it asks the page to register the track again. Where service workers aren't available or a stream fails, the player falls back to downloading and decrypting the whole track first, as before. Downloads always use the whole file.

## Video tab

A large YouTube player (privacy-enhanced embed, never autoplays, so plays count as views) with the label's playlists under it (`PLAYLISTS` in `web/src/lib/youtube.ts`), read through the YouTube Data API so new uploads show up on their own. The player opens on the current track's music video when the lyrics site has one (its `PV`). Starting a video pauses the demo audio and vice versa, over `postMessage`; no YouTube script runs on the page. Requests to YouTube send only the site's origin as referrer, never the share link.

Work-in-progress cuts: put a `wip.txt` at the library root (`K:\Demos_Export\wip.txt`), one YouTube link per line (blank lines and `#` comments are skipped). `demos` publishes it encrypted in the manifest, so the links never appear in the site's public code. With the share link, the Video tab shows a WIP button first, listing those videos (titles and thumbnails come from YouTube, unlisted ones included). Without a `wip.txt`, a publish keeps the list already on the site; an empty `wip.txt` clears it.

The API key (`VITE_YOUTUBE_KEY` in `web/.env.production` and `.env.development`) belongs to the Google Cloud project `savestate-fm` and is restricted to `https://*.savestate.fm/*` and `http://localhost:5173/*` referrers and to the YouTube Data API, so it is safe to commit.

## Moving to Windows / WSL later

Paths are Unicode NFC-normalized, so the same files publish to the same identities on macOS and Linux. Copy `~/.config/demos/secret` (keep it 0600) and `credentials.toml`, point `library_root` at the WSL mount of the audio drive (e.g. `/mnt/d/demos`), and run `demos -n`. It should report everything unchanged. Changed mtimes cost one re-hash but no re-upload.

## Not done yet

- `.artist.toml` is reserved and has no fields yet.
