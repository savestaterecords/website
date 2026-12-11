//! publish / prune / sync.
//!
//! Order of operations keeps the website consistent at every moment:
//!   1. upload new encrypted objects (content-addressed names, so nothing in use is overwritten)
//!   2. replace the manifest in one PUT (atomic)
//!   3. delete objects the new manifest no longer references

use crate::crypto::{self, INFO_MANIFEST, INFO_OBJECT, Secret};
use crate::manifest::{AlbumInfo, Manifest, ObjRef, State, Track};
use crate::media::{Cache, Transcoder, sha256_file};
use crate::remote::{CACHE_IMMUTABLE, CACHE_MANIFEST, Remote};
use crate::scan::{self, AlbumKey, Local};
use anyhow::{Context, Result, bail};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Publish,
    Prune,
    Sync,
}

impl Mode {
    fn uploads(self) -> bool {
        self != Mode::Prune
    }
    fn deletes(self) -> bool {
        self != Mode::Publish
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    pub add: Vec<String>,
    pub replace: Vec<String>,
    pub delete: Vec<String>,
    pub unchanged: usize,
    pub remote_only_kept: usize,
    pub art_upload: Vec<AlbumKey>,
    pub art_delete: Vec<AlbumKey>,
}

impl Plan {
    pub fn is_destructive(&self) -> bool {
        !self.delete.is_empty() || !self.art_delete.is_empty()
    }
}

pub struct Ctx<'a> {
    pub secret: &'a Secret,
    pub remote: &'a dyn Remote,
    pub cache: &'a mut Cache,
    pub tx: &'a dyn Transcoder,
}

pub struct Prepared {
    pub mode: Mode,
    pub outbox: bool,
    pub local: Local,
    /// path -> WAV sha256 (empty for prune)
    pub wav_hashes: BTreeMap<String, String>,
    /// album -> cover sha256 (empty for prune)
    pub art_hashes: BTreeMap<AlbumKey, String>,
    pub remote: Manifest,
    pub plan: Plan,
}

pub struct Outcome {
    pub manifest_written: bool,
    pub uploaded: usize,
    pub deleted_objects: usize,
    pub tracks: usize,
}

pub fn fetch_manifest(secret: &Secret, remote: &dyn Remote) -> Result<Manifest> {
    match remote.get(&secret.manifest_key())? {
        None => Ok(Manifest::default()),
        Some(bytes) => {
            // A manifest we can't read must stop everything; treating it as
            // empty would make `sync` delete the whole library.
            let json = crypto::decrypt(secret, INFO_MANIFEST, &bytes)
                .context("remote manifest exists but can't be decrypted with this secret")?;
            serde_json::from_slice(&json).context("remote manifest is not valid JSON")
        }
    }
}

pub fn plan(
    mode: Mode,
    local: &Local,
    wav_hashes: &BTreeMap<String, String>,
    art_hashes: &BTreeMap<AlbumKey, String>,
    remote: &State,
) -> Plan {
    let mut p = Plan::default();
    for path in local.tracks.keys() {
        match remote.tracks.get(path) {
            None if mode.uploads() => p.add.push(path.clone()),
            Some((_, t)) if mode.uploads() && wav_hashes.get(path) != Some(&t.wav_sha256) => {
                p.replace.push(path.clone())
            }
            Some(_) => p.unchanged += 1,
            None => {}
        }
    }
    for path in remote.tracks.keys() {
        if !local.tracks.contains_key(path) {
            if mode.deletes() {
                p.delete.push(path.clone());
            } else {
                p.remote_only_kept += 1;
            }
        }
    }
    for (key, album) in &local.albums {
        // a cover only matters for an album that has tracks, here or on the site
        let has_tracks = local.tracks.values().any(|t| &t.key == key)
            || (!mode.deletes() && remote.tracks.values().any(|(k, _)| k == key));
        if !has_tracks {
            continue;
        }
        let remote_art = remote.albums.get(key).and_then(|a| a.art.as_ref());
        match (&album.art, remote_art) {
            (Some(_), r) if mode.uploads() => {
                if r.map(|r| &r.sha256) != art_hashes.get(key) {
                    p.art_upload.push(key.clone());
                }
            }
            (None, Some(_)) if mode.deletes() => p.art_delete.push(key.clone()),
            _ => {}
        }
    }
    p
}

/// Outbox: a file named only by number ("05.wav") stands for the site's
/// track 05 in that album, and takes over its path (so its title stays).
fn resolve_by_number(local: &mut Local, remote: &State) -> Result<()> {
    let mut out = BTreeMap::new();
    for (path, mut t) in std::mem::take(&mut local.tracks) {
        let n = if t.number.is_none() && t.title.chars().all(|c| c.is_ascii_digit()) {
            t.title.parse::<u32>().ok()
        } else {
            None
        };
        if let Some(n) = n {
            let hits: Vec<&Track> =
                remote.tracks.values().filter(|(k, rt)| *k == t.key && rt.number == Some(n)).map(|(_, rt)| rt).collect();
            match hits.as_slice() {
                [rt] => {
                    t.number = rt.number;
                    t.title = rt.title.clone();
                    out.insert(rt.path.clone(), t);
                    continue;
                }
                [] => bail!("{path}: the site has no track {n:02} in that album (see `demos ls`)"),
                _ => bail!("{path}: the site has several tracks numbered {n:02} in that album"),
            }
        }
        out.insert(path, t);
    }
    local.tracks = out;
    Ok(())
}

pub fn prepare(mode: Mode, outbox: bool, root: &Path, ctx: &mut Ctx) -> Result<Prepared> {
    if outbox && mode != Mode::Publish {
        bail!("library_root is an outbox (outbox = true): only `demos publish` can run, since prune/sync would delete everything not in it");
    }
    let mut local = scan::scan(root)?;
    let remote = fetch_manifest(ctx.secret, ctx.remote)?;
    if outbox {
        resolve_by_number(&mut local, &remote.to_state())?;
    }
    let mut wav_hashes = BTreeMap::new();
    let mut art_hashes = BTreeMap::new();
    if mode.uploads() {
        for (path, t) in &local.tracks {
            wav_hashes.insert(path.clone(), ctx.cache.wav_sha256(&t.file)?);
        }
        ctx.cache.save()?;
        for (key, album) in &local.albums {
            if let Some(art) = &album.art {
                art_hashes.insert(key.clone(), sha256_file(&art.file)?);
            }
        }
    }
    let plan = plan(mode, &local, &wav_hashes, &art_hashes, &remote.to_state());
    Ok(Prepared { mode, outbox, local, wav_hashes, art_hashes, remote, plan })
}

fn upload_object(
    ctx: &mut Ctx,
    existing: &mut BTreeSet<String>,
    kind: &str,
    mime: &str,
    bytes: &[u8],
    label: &str,
) -> Result<(ObjRef, bool)> {
    let sha256 = crypto::sha256_hex(bytes);
    let id = ctx.secret.object_id(kind, &sha256);
    let mut uploaded = false;
    if !existing.contains(&id) {
        eprintln!("  upload  {label}");
        let ct = crypto::encrypt(ctx.secret, INFO_OBJECT, bytes)?;
        ctx.remote.put(&crypto::object_key(&id), &ct, CACHE_IMMUTABLE)?;
        existing.insert(id.clone());
        uploaded = true;
    }
    Ok((ObjRef { id, mime: mime.to_string(), size: bytes.len() as u64, sha256 }, uploaded))
}

/// Removes the given track paths from the site (works in any mode, outbox included).
/// Same order as publishing: new manifest first, then unreferenced objects.
pub fn remove_tracks(secret: &Secret, remote: &dyn Remote, paths: &[String]) -> Result<Outcome> {
    let old = fetch_manifest(secret, remote)?;
    let mut st = old.to_state();
    for p in paths {
        if st.tracks.remove(p).is_none() {
            bail!("not on the site: {p} (see `demos ls`)");
        }
    }
    st.albums.retain(|k, _| st.tracks.values().any(|(tk, _)| tk == k));
    let manifest = st.to_manifest();
    let json = serde_json::to_vec(&manifest)?;
    remote.put(&secret.manifest_key(), &crypto::encrypt(secret, INFO_MANIFEST, &json)?, CACHE_MANIFEST)?;
    let new_ids = manifest.object_ids();
    let mut deleted_objects = 0;
    for id in old.object_ids().difference(&new_ids) {
        remote.delete(&crypto::object_key(id))?;
        deleted_objects += 1;
    }
    Ok(Outcome { manifest_written: true, uploaded: 0, deleted_objects, tracks: manifest.track_count() })
}

/// Moves tracks on the site to new paths (number, title and album come from the
/// new path, read the same way as a library file). No audio is re-uploaded, and
/// the manifest is written once, after every move has been checked.
pub fn move_tracks(secret: &Secret, remote: &dyn Remote, moves: &[(String, String)]) -> Result<Outcome> {
    let old = fetch_manifest(secret, remote)?;
    let mut st = old.to_state();
    for (from, to) in moves {
        let is_wav = |p: &str| p.to_lowercase().ends_with(".wav");
        match (is_wav(from), is_wav(to)) {
            (true, true) => move_one(&mut st, from, to)?,
            (false, false) => move_album(&mut st, from, to)?,
            _ => bail!("{from} -> {to}: move a track to a .wav path, or an album folder to a folder"),
        }
    }
    st.albums.retain(|k, _| st.tracks.values().any(|(tk, _)| tk == k));
    let manifest = st.to_manifest();
    let json = serde_json::to_vec(&manifest)?;
    remote.put(&secret.manifest_key(), &crypto::encrypt(secret, INFO_MANIFEST, &json)?, CACHE_MANIFEST)?;
    Ok(Outcome { manifest_written: true, uploaded: 0, deleted_objects: 0, tracks: manifest.track_count() })
}

/// Renames an album folder on the site ("XROSZ/Album 01" -> "XROSZ/Debut"): its tracks,
/// cover, year, order and tracklist move with it.
fn move_album(st: &mut State, from: &str, to: &str) -> Result<()> {
    let key = |p: &str| -> Result<AlbumKey> {
        match p.trim_end_matches('/').split('/').collect::<Vec<_>>().as_slice() {
            [a, al] if !scan::is_misc(al) => Ok(AlbumKey { artist: Some(a.to_string()), album: Some(al.to_string()) }),
            _ => bail!("{p}: expected <artist>/<album>"),
        }
    };
    let (old, new) = (key(from)?, key(&scan::nfc(to))?);
    if old.artist != new.artist {
        bail!("{from} -> {to}: an album can only be renamed within its artist");
    }
    if st.albums.contains_key(&new) || st.tracks.values().any(|(k, _)| k == &new) {
        bail!("already on the site: {to}");
    }
    let mut info = st.albums.remove(&old).with_context(|| format!("no album on the site: {from} (see `demos ls`)"))?;
    if info.title.as_deref() == new.album.as_deref() {
        info.title = None;
    }
    st.albums.insert(new.clone(), info);
    let prefix = format!("{}/{}/", new.artist.as_deref().unwrap_or_default(), new.album.as_deref().unwrap_or_default());
    let paths: Vec<String> = st.tracks.iter().filter(|(_, (k, _))| k == &old).map(|(p, _)| p.clone()).collect();
    for path in paths {
        let (_, mut track) = st.tracks.remove(&path).expect("listed above");
        track.path = format!("{prefix}{}", path.rsplit('/').next().unwrap_or_default());
        st.tracks.insert(track.path.clone(), (new.clone(), track));
    }
    Ok(())
}

fn move_one(st: &mut State, from: &str, to: &str) -> Result<()> {
    let to = scan::nfc(to);
    if st.tracks.contains_key(&to) {
        bail!("already on the site: {to}");
    }
    let (_, mut track) = st.tracks.remove(from).with_context(|| format!("not on the site: {from} (see `demos ls`)"))?;
    let parts: Vec<&str> = to.split('/').collect();
    let (key, file) = match parts.as_slice() {
        [m, f] if scan::is_misc(m) => (AlbumKey { artist: None, album: None }, *f),
        [a, m, f] if scan::is_misc(m) => (AlbumKey { artist: Some(a.to_string()), album: None }, *f),
        [a, al, f] => (AlbumKey { artist: Some(a.to_string()), album: Some(al.to_string()) }, *f),
        _ => bail!("{to}: expected <artist>/<album>/<file>.wav, <artist>/misc/<file>.wav or misc/<file>.wav"),
    };
    let stem = file.strip_suffix(".wav").or_else(|| file.strip_suffix(".WAV")).with_context(|| format!("{to}: must end in .wav"))?;
    let (number, title) = scan::parse_track_name(stem);
    track.path = to.clone();
    track.number = number;
    track.title = title;
    st.albums.entry(key.clone()).or_insert(AlbumInfo { title: None, year: None, release_order: None, art: None, tracklist: vec![] });
    st.tracks.insert(to, (key, track));
    Ok(())
}

pub fn execute(prep: &Prepared, ctx: &mut Ctx) -> Result<Outcome> {
    let Prepared { mode, outbox, local, wav_hashes, art_hashes, remote, plan } = prep;
    let mode = *mode;
    let old_ids = remote.object_ids();
    let mut present = old_ids.clone();
    let mut uploaded = 0;
    let mut st = remote.to_state();

    // wip.txt replaces the site's list; without one, the site's list stays
    if let Some(wip) = &local.wip {
        st.wip = wip.clone();
    }

    // tracks
    for path in &plan.delete {
        st.tracks.remove(path);
    }
    for path in plan.add.iter().chain(&plan.replace) {
        let lt = &local.tracks[path];
        let wav_sha = &wav_hashes[path];
        eprintln!("  encode  {path}");
        let (mp3, mp3_path) = ctx.cache.mp3(&lt.file, wav_sha, ctx.tx)?;
        let bytes = fs::read(&mp3_path)?;
        let (audio, up) = upload_object(ctx, &mut present, "audio", "audio/mpeg", &bytes, path)?;
        uploaded += up as usize;
        let trim = ctx.cache.trim(&mp3, ctx.tx)?;
        let track = Track {
            path: path.clone(),
            number: lt.number,
            title: lt.title.clone(),
            duration: mp3.duration,
            start: trim.start,
            end: trim.end,
            wav_sha256: wav_sha.clone(),
            audio,
            vocal: None,
        };
        st.tracks.insert(path.clone(), (lt.key.clone(), track));
    }

    // Unchanged tracks still get current silence-trim points (no re-upload;
    // the MP3 comes from the local cache).
    if mode.uploads() {
        for (path, lt) in &local.tracks {
            if plan.add.contains(path) || plan.replace.contains(path) {
                continue;
            }
            if let Some((_, track)) = st.tracks.get_mut(path) {
                let (mp3, _) = ctx.cache.mp3(&lt.file, &wav_hashes[path], ctx.tx)?;
                let trim = ctx.cache.trim(&mp3, ctx.tx)?;
                track.start = trim.start;
                track.end = trim.end;
            }
        }
    }

    // albums
    if mode.uploads() {
        for (key, album) in &local.albums {
            let old_art = st.albums.get(key).and_then(|a| a.art.clone());
            let art = if plan.art_upload.contains(key) {
                let file = &album.art.as_ref().unwrap().file;
                let bytes = fs::read(file)?;
                debug_assert_eq!(Some(&crypto::sha256_hex(&bytes)), art_hashes.get(key));
                let label = format!(
                    "{}/{}/cover",
                    key.artist.as_deref().unwrap_or("misc"),
                    key.album.as_deref().unwrap_or("misc")
                );
                let (r, up) =
                    upload_object(ctx, &mut present, "art", &album.art.as_ref().unwrap().mime, &bytes, &label)?;
                uploaded += up as usize;
                Some(r)
            } else if album.art.is_none() && mode == Mode::Sync {
                None
            } else {
                old_art
            };
            // Outbox: the site's metadata stays, and an .album.toml changes only the
            // fields it sets (a file with just `title = ...` renames the album).
            let keep = if *outbox { st.albums.get(key).cloned() } else { None };
            let m = &album.meta;
            let info = match keep {
                Some(site) => AlbumInfo {
                    title: m.title.clone().or(site.title),
                    year: m.year.or(site.year),
                    release_order: m.release_order.or(site.release_order),
                    art,
                    tracklist: m.tracklist.clone().unwrap_or(site.tracklist),
                },
                None => AlbumInfo {
                    title: album.meta.title.clone(),
                    year: album.meta.year,
                    release_order: album.meta.release_order,
                    art,
                    tracklist: album.meta.tracklist.clone().unwrap_or_default(),
                },
            };
            st.albums.insert(key.clone(), info);
        }
    }
    if mode == Mode::Prune {
        for key in &plan.art_delete {
            if let Some(info) = st.albums.get_mut(key) {
                info.art = None;
            }
        }
    }
    if mode.deletes() {
        st.albums.retain(|k, _| local.albums.contains_key(k) || st_has_tracks(&st.tracks, k));
    }

    let manifest = st.to_manifest();
    let manifest_written = &manifest != remote;
    if manifest_written {
        let json = serde_json::to_vec(&manifest)?;
        let ct = crypto::encrypt(ctx.secret, INFO_MANIFEST, &json)?;
        ctx.remote.put(&ctx.secret.manifest_key(), &ct, CACHE_MANIFEST)?;
    }

    // Only after the new manifest is live: remove objects nothing references.
    let new_ids = manifest.object_ids();
    let mut deleted_objects = 0;
    for id in old_ids.difference(&new_ids) {
        ctx.remote.delete(&crypto::object_key(id))?;
        deleted_objects += 1;
    }

    Ok(Outcome { manifest_written, uploaded, deleted_objects, tracks: manifest.track_count() })
}

fn st_has_tracks(tracks: &BTreeMap<String, (AlbumKey, Track)>, key: &AlbumKey) -> bool {
    tracks.values().any(|(k, _)| k == key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::tests::FakeTranscoder;
    use crate::remote::DirRemote;
    use std::cell::Cell;

    struct Env {
        lib: tempfile::TempDir,
        cache_dir: tempfile::TempDir,
        remote: DirRemote,
        _remote_dir: tempfile::TempDir,
        secret: Secret,
        tx: FakeTranscoder,
        outbox: bool,
    }

    impl Env {
        fn new() -> Env {
            let remote_dir = tempfile::tempdir().unwrap();
            Env {
                lib: tempfile::tempdir().unwrap(),
                cache_dir: tempfile::tempdir().unwrap(),
                remote: DirRemote { root: remote_dir.path().to_path_buf() },
                _remote_dir: remote_dir,
                secret: Secret::from_bytes([42; 32]),
                tx: FakeTranscoder { calls: Cell::new(0) },
                outbox: false,
            }
        }

        fn write(&self, rel: &str, body: &[u8]) {
            let p = self.lib.path().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, body).unwrap();
        }

        fn remove(&self, rel: &str) {
            fs::remove_file(self.lib.path().join(rel)).unwrap();
        }

        fn run(&self, mode: Mode) -> (Plan, Outcome) {
            let mut cache = Cache::open(self.cache_dir.path()).unwrap();
            let mut ctx = Ctx { secret: &self.secret, remote: &self.remote, cache: &mut cache, tx: &self.tx };
            let prep = prepare(mode, self.outbox, self.lib.path(), &mut ctx).unwrap();
            let out = execute(&prep, &mut ctx).unwrap();
            self.assert_consistent();
            (prep.plan, out)
        }

        fn manifest(&self) -> Manifest {
            fetch_manifest(&self.secret, &self.remote).unwrap()
        }

        fn paths(&self) -> Vec<String> {
            self.manifest().to_state().tracks.keys().cloned().collect()
        }

        fn stored_objects(&self) -> BTreeSet<String> {
            let dir = self.remote.root.join("o");
            if !dir.exists() {
                return BTreeSet::new();
            }
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect()
        }

        /// Every referenced object exists, and nothing unreferenced is left behind.
        fn assert_consistent(&self) {
            assert_eq!(self.manifest().object_ids(), self.stored_objects());
        }
    }

    #[test]
    fn publish_from_empty_then_noop() {
        let e = Env::new();
        e.write("lllll/Album One/01-Intro.wav", b"intro");
        e.write("lllll/Album One/cover.jpg", b"jpg");
        e.write("misc/Untitled.wav", b"untitled");

        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan.add.len(), 2);
        assert_eq!(plan.art_upload.len(), 1);
        assert_eq!(out.uploaded, 3);
        assert_eq!(e.tx.calls.get(), 2);

        let m = e.manifest();
        assert_eq!(m.artists[0].albums[0].tracks[0].start, Some(1.75));
        assert_eq!(m.artists[0].albums[0].tracks[0].end, Some(10.5));
        assert_eq!(m.artists[0].name, "lllll");
        assert_eq!(m.artists[0].albums[0].tracks[0].title, "Intro");
        assert!(m.artists[0].albums[0].art.is_some());

        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan, Plan { unchanged: 2, ..Default::default() });
        assert!(!out.manifest_written);
        assert_eq!(out.uploaded, 0);
        assert_eq!(e.tx.calls.get(), 2);
    }

    #[test]
    fn changed_wav_replaces_and_cleans_up() {
        let e = Env::new();
        e.write("XROSZ/Album/01-Demo.wav", b"v1");
        e.run(Mode::Publish);
        let old = e.stored_objects();

        e.write("XROSZ/Album/01-Demo.wav", b"v2-longer");
        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan.replace, vec!["XROSZ/Album/01-Demo.wav"]);
        assert_eq!(out.deleted_objects, 1);
        assert!(e.stored_objects().is_disjoint(&old));
    }

    #[test]
    fn publish_keeps_remote_only_prune_and_sync_remove() {
        let e = Env::new();
        e.write("a/misc/One.wav", b"1");
        e.write("a/misc/Two.wav", b"2");
        e.run(Mode::Publish);
        e.remove("a/misc/Two.wav");

        let (plan, _) = e.run(Mode::Publish);
        assert_eq!(plan.remote_only_kept, 1);
        assert_eq!(e.paths().len(), 2);

        let (plan, out) = e.run(Mode::Prune);
        assert_eq!(plan.delete, vec!["a/misc/Two.wav"]);
        assert!(plan.is_destructive());
        assert_eq!(out.deleted_objects, 1);
        assert_eq!(e.paths(), vec!["a/misc/One.wav"]);

        e.write("a/misc/Three.wav", b"3");
        e.remove("a/misc/One.wav");
        let (plan, _) = e.run(Mode::Sync);
        assert_eq!(plan.add, vec!["a/misc/Three.wav"]);
        assert_eq!(plan.delete, vec!["a/misc/One.wav"]);
        assert_eq!(e.paths(), vec!["a/misc/Three.wav"]);
    }

    #[test]
    fn prune_never_uploads_or_transcodes() {
        let e = Env::new();
        e.write("a/misc/One.wav", b"1");
        e.run(Mode::Publish);
        let calls = e.tx.calls.get();
        e.write("a/misc/New.wav", b"new");
        e.write("a/misc/One.wav", b"changed");
        let (plan, out) = e.run(Mode::Prune);
        assert!(plan.add.is_empty() && plan.replace.is_empty());
        assert_eq!(out.uploaded, 0);
        assert_eq!(e.tx.calls.get(), calls);
        assert_eq!(e.paths(), vec!["a/misc/One.wav"]);
    }

    #[test]
    fn rename_is_delete_plus_add_without_reupload() {
        let e = Env::new();
        e.write("a/Album/01-Old Name.wav", b"same audio");
        e.run(Mode::Publish);
        fs::rename(e.lib.path().join("a/Album/01-Old Name.wav"), e.lib.path().join("a/Album/01-New Name.wav"))
            .unwrap();
        let (plan, out) = e.run(Mode::Sync);
        assert_eq!(plan.add, vec!["a/Album/01-New Name.wav"]);
        assert_eq!(plan.delete, vec!["a/Album/01-Old Name.wav"]);
        assert_eq!(out.uploaded, 0, "same content, same object");
        assert_eq!(out.deleted_objects, 0, "object still referenced");
        assert_eq!(e.manifest().artists[0].albums[0].tracks[0].title, "New Name");
    }

    #[test]
    fn art_and_metadata_changes_do_not_transcode() {
        let e = Env::new();
        e.write("a/Album/01-T.wav", b"t");
        e.write("a/Album/cover.png", b"png1");
        e.run(Mode::Publish);
        let calls = e.tx.calls.get();

        e.write("a/Album/cover.png", b"png2");
        e.write("a/Album/.album.toml", b"title = \"Renamed\"\nyear = 2027\nrelease_order = 1");
        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan.art_upload.len(), 1);
        assert_eq!(out.uploaded, 1);
        assert_eq!(out.deleted_objects, 1, "old cover removed");
        assert_eq!(e.tx.calls.get(), calls);
        let album = &e.manifest().artists[0].albums[0];
        assert_eq!(album.title, "Renamed");
        assert_eq!(album.year, Some(2027));

        // removing the cover: publish keeps it, sync removes it
        e.remove("a/Album/cover.png");
        let (plan, _) = e.run(Mode::Publish);
        assert!(plan.art_delete.is_empty());
        assert!(e.manifest().artists[0].albums[0].art.is_some());
        let (plan, _) = e.run(Mode::Sync);
        assert_eq!(plan.art_delete.len(), 1);
        assert!(e.manifest().artists[0].albums[0].art.is_none());
    }

    #[test]
    fn unreadable_manifest_stops_everything() {
        let e = Env::new();
        e.write("a/misc/One.wav", b"1");
        e.run(Mode::Publish);
        let other = Secret::from_bytes([1; 32]);
        // write a manifest under the other secret's key location? simpler: corrupt ours
        let key = e.secret.manifest_key();
        let mut bytes = e.remote.get(&key).unwrap().unwrap();
        let n = bytes.len();
        bytes[n - 1] ^= 1;
        e.remote.put(&key, &bytes, "").unwrap();
        assert!(fetch_manifest(&e.secret, &e.remote).is_err());
        // a different secret simply sees no library
        assert_eq!(fetch_manifest(&other, &e.remote).unwrap(), Manifest::default());
    }

    #[test]
    fn unavailable_root_fails() {
        let e = Env::new();
        let mut cache = Cache::open(e.cache_dir.path()).unwrap();
        let mut ctx = Ctx { secret: &e.secret, remote: &e.remote, cache: &mut cache, tx: &e.tx };
        assert!(prepare(Mode::Sync, false, Path::new("/nope/not/mounted"), &mut ctx).is_err());
    }

    #[test]
    fn outbox_replaces_audio_by_number_and_keeps_metadata() {
        let mut e = Env::new();
        e.write("reset memory/夢/04-into the ground.wav", b"four");
        e.write("reset memory/夢/05-life everlasting.wav", b"five-old");
        e.write("reset memory/夢/cover.jpg", b"jpg");
        e.write("reset memory/夢/.album.toml", b"release_order = 3\nyear = 2028");
        e.write("XROSZ/Panda/01-Panda.wav", b"panda");
        e.run(Mode::Publish);
        let before = e.manifest();

        // the outbox holds just the new take, named by number
        fs::remove_dir_all(e.lib.path().join("reset memory")).unwrap();
        fs::remove_dir_all(e.lib.path().join("XROSZ")).unwrap();
        e.write("reset memory/夢/05.wav", b"five-new");
        e.outbox = true;
        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan.replace, vec!["reset memory/夢/05-life everlasting.wav"]);
        assert!(plan.add.is_empty() && plan.delete.is_empty());
        assert_eq!(out.uploaded, 1);
        assert_eq!(out.deleted_objects, 1, "old take removed");

        let after = e.manifest();
        let album = |m: &Manifest| m.artists.iter().find(|a| a.name == "reset memory").unwrap().albums[0].clone();
        let (a, b) = (album(&before), album(&after));
        assert_eq!((b.title.as_str(), b.year, b.release_order), (a.title.as_str(), a.year, a.release_order));
        assert_eq!(b.art, a.art, "cover kept");
        assert_eq!(b.tracks[1].title, "life everlasting");
        assert_ne!(b.tracks[1].audio, a.tracks[1].audio);
        assert_eq!(b.tracks[0], a.tracks[0], "other tracks untouched");
        assert_eq!(after.track_count(), 3, "XROSZ untouched");

        // unknown number and destructive modes are refused
        e.write("reset memory/夢/09.wav", b"nine");
        let mut cache = Cache::open(e.cache_dir.path()).unwrap();
        let mut ctx = Ctx { secret: &e.secret, remote: &e.remote, cache: &mut cache, tx: &e.tx };
        let err = prepare(Mode::Publish, true, e.lib.path(), &mut ctx).err().unwrap().to_string();
        assert!(err.contains("no track 09"), "{err}");
        assert!(prepare(Mode::Sync, true, e.lib.path(), &mut ctx).is_err());
        assert!(prepare(Mode::Prune, true, e.lib.path(), &mut ctx).is_err());
    }

    #[test]
    fn outbox_cover_only_folder_updates_art() {
        let mut e = Env::new();
        e.write("XROSZ/Album 01/01-SexualToolbox.wav", b"one");
        e.write("XROSZ/Album 03/02-Enough.wav", b"two");
        e.run(Mode::Publish);
        fs::remove_dir_all(e.lib.path().join("XROSZ")).unwrap();
        e.write("XROSZ/Album 01/cover.jpg", b"art-16");
        e.write("XROSZ/Nope/cover.jpg", b"stray");
        e.outbox = true;
        let (plan, out) = e.run(Mode::Publish);
        assert_eq!(plan.art_upload.len(), 1, "only the album that exists on the site");
        assert_eq!(out.uploaded, 1);
        assert_eq!(e.tx.calls.get(), 2, "no audio re-encode");
        let m = e.manifest();
        let a1 = m.artists[0].albums.iter().find(|a| a.title == "Album 01").unwrap();
        let a3 = m.artists[0].albums.iter().find(|a| a.title == "Album 03").unwrap();
        assert!(a1.art.is_some() && a3.art.is_none());
        assert_eq!(m.track_count(), 2);
    }

    #[test]
    fn rm_removes_only_named_tracks() {
        let e = Env::new();
        e.write("lllll/loops/20 [open].wav", b"a");
        e.write("lllll/loops/95_2 [open].wav", b"b");
        e.write("lllll/loops/cover.jpg", b"art");
        e.write("lllll/other/01-x.wav", b"c");
        e.run(Mode::Publish);
        let out = remove_tracks(&e.secret, &e.remote, &["lllll/loops/20 [open].wav".into()]).unwrap();
        assert_eq!(out.deleted_objects, 1);
        assert_eq!(e.paths(), vec!["lllll/loops/95_2 [open].wav", "lllll/other/01-x.wav"]);
        assert!(e.manifest().artists[0].albums.iter().any(|a| a.title == "loops" && a.art.is_some()), "album and cover stay");
        assert!(remove_tracks(&e.secret, &e.remote, &["nope.wav".into()]).is_err());
        e.assert_consistent();
    }

    #[test]
    fn mv_renumbers_without_upload_and_tracklist_applies() {
        let mut e = Env::new();
        e.write("XROSZ/Revenged Ten Times/01-Revenged Ten Times.wav", b"r");
        e.write("XROSZ/Revenged Ten Times/03-Downfall.wav", b"d");
        e.write("XROSZ/Revenged Ten Times/cover.jpg", b"art");
        e.run(Mode::Publish);
        let ids = e.stored_objects();
        move_tracks(&e.secret, &e.remote, &[("XROSZ/Revenged Ten Times/03-Downfall.wav".into(), "XROSZ/Revenged Ten Times/04-Downfall.wav".into())])
            .unwrap();
        assert_eq!(e.stored_objects(), ids, "nothing uploaded or removed");
        let t = &e.manifest().artists[0].albums[0].tracks[1];
        assert_eq!((t.number, t.title.as_str()), (Some(4), "Downfall"));
        assert!(move_tracks(&e.secret, &e.remote, &[("nope.wav".into(), "XROSZ/x/01-a.wav".into())]).is_err());

        // outbox folder with only an .album.toml: metadata + tracklist, art and tracks kept
        fs::remove_dir_all(e.lib.path().join("XROSZ")).unwrap();
        e.write(
            "XROSZ/Revenged Ten Times/.album.toml",
            "release_order = 2\nyear = 2027\ntracklist = [\"Revenged Ten Times\", \"BlackLiquor\", \"Old Habits\", \"Downfall\"]".as_bytes(),
        );
        e.outbox = true;
        let (plan, out) = e.run(Mode::Publish);
        assert!(plan.add.is_empty() && plan.replace.is_empty() && out.uploaded == 0);
        let a = &e.manifest().artists[0].albums[0];
        assert_eq!((a.year, a.release_order, a.tracklist.len()), (Some(2027), Some(2), 4));
        assert!(a.art.is_some());
        assert_eq!(a.tracks.len(), 2);

        // a toml that sets only the title keeps year, order and tracklist
        e.write("XROSZ/Revenged Ten Times/.album.toml", b"title = \"_Revenged Ten Times\"");
        e.run(Mode::Publish);
        let a = &e.manifest().artists[0].albums[0];
        assert_eq!((a.title.as_str(), a.year, a.release_order, a.tracklist.len()), ("_Revenged Ten Times", Some(2027), Some(2), 4));

        // several moves in one go, demo names keep their underscore
        move_tracks(
            &e.secret,
            &e.remote,
            &[
                ("XROSZ/Revenged Ten Times/01-Revenged Ten Times.wav".into(), "XROSZ/Revenged Ten Times/01- _Revenged Ten Times.wav".into()),
                ("XROSZ/Revenged Ten Times/04-Downfall.wav".into(), "XROSZ/Revenged Ten Times/04 _Downfall.wav".into()),
            ],
        )
        .unwrap();
        let titles: Vec<String> = e.manifest().artists[0].albums[0].tracks.iter().map(|t| t.title.clone()).collect();
        assert_eq!(titles, vec!["_Revenged Ten Times", "_Downfall"]);

        // an album folder rename carries tracks, cover and metadata
        move_tracks(&e.secret, &e.remote, &[("XROSZ/Revenged Ten Times".into(), "XROSZ/_Revenged Ten Times".into())]).unwrap();
        let a = &e.manifest().artists[0].albums[0];
        assert_eq!((a.dir.as_deref(), a.title.as_str(), a.year, a.tracklist.len()), (Some("_Revenged Ten Times"), "_Revenged Ten Times", Some(2027), 4));
        assert!(a.art.is_some());
        assert!(a.tracks.iter().all(|t| t.path.starts_with("XROSZ/_Revenged Ten Times/")));
        assert_eq!(e.stored_objects(), ids, "nothing uploaded or removed");
        assert!(move_tracks(&e.secret, &e.remote, &[("XROSZ/nope".into(), "XROSZ/x".into())]).is_err());
        e.assert_consistent();
    }

    #[test]
    fn wip_list_comes_from_wip_txt() {
        let e = Env::new();
        e.write("XROSZ/Album/01-a.wav", b"a");
        e.write("wip.txt", b"# rough cuts\nyoutu.be/AAAAAAAAAAA\n\n  https://youtu.be/BBBBBBBBBBB  \n");
        e.run(Mode::Publish);
        assert_eq!(e.manifest().wip, vec!["youtu.be/AAAAAAAAAAA", "https://youtu.be/BBBBBBBBBBB"]);
        // without the file the list stays; an emptied file clears it
        e.remove("wip.txt");
        e.run(Mode::Publish);
        assert_eq!(e.manifest().wip.len(), 2);
        e.write("wip.txt", b"");
        e.run(Mode::Publish);
        assert!(e.manifest().wip.is_empty());
        e.assert_consistent();
    }

    #[test]
    fn storage_names_are_opaque() {
        let e = Env::new();
        e.write("lllll/Secret Album/01-Hidden Title.wav", b"x");
        e.write("lllll/Secret Album/cover.jpg", b"y");
        e.run(Mode::Publish);
        for entry in walkdir::WalkDir::new(&e.remote.root) {
            let entry = entry.unwrap();
            let name = entry.path().to_string_lossy().to_lowercase();
            assert!(!name.contains("secret") && !name.contains("hidden") && !name.contains("lllll"));
            if entry.file_type().is_file() {
                let bytes = fs::read(entry.path()).unwrap();
                assert!(!bytes.windows(6).any(|w| w == b"Hidden"));
            }
        }
    }
}
