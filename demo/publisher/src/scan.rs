//! Reads the local demos directory into a `Local` library.
//!
//! Supported layout (everything else is ignored):
//!   /[artist]/[album]/*.wav   album tracks (+ optional .album.toml, cover.jpg/png)
//!   /[artist]/misc/*.wav      artist's loose demos
//!   /misc/*.wav               demos with no artist

use anyhow::{Context, Result, bail};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

/// Which album a track belongs to. `None` artist = top-level misc;
/// `None` album = the artist's misc grouping.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize, serde::Deserialize)]
pub struct AlbumKey {
    pub artist: Option<String>,
    pub album: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LocalArt {
    pub file: PathBuf,
    pub mime: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AlbumToml {
    pub title: Option<String>,
    pub release_order: Option<i64>,
    pub year: Option<i32>,
    /// Track names by position (1st entry = track 1). Names numbers that have no
    /// audio yet, so the site shows them as named placeholders.
    pub tracklist: Option<Vec<String>>,
}

#[derive(Debug, Clone)]
pub struct LocalAlbum {
    pub meta: AlbumToml,
    pub art: Option<LocalArt>,
}

#[derive(Debug, Clone)]
pub struct LocalTrack {
    pub key: AlbumKey,
    pub number: Option<u32>,
    pub title: String,
    pub file: PathBuf,
}

#[derive(Debug, Clone, Default)]
pub struct Local {
    pub albums: BTreeMap<AlbumKey, LocalAlbum>,
    pub tracks: BTreeMap<String, LocalTrack>,
    /// wip.txt at the library root, if present: one video link per line.
    pub wip: Option<Vec<String>>,
}

pub fn nfc(s: &str) -> String {
    s.nfc().collect()
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

fn is_wav(name: &str) -> bool {
    !is_hidden(name) && name.to_ascii_lowercase().ends_with(".wav")
}

pub fn is_misc(name: &str) -> bool {
    name.eq_ignore_ascii_case("misc")
}

/// "01-Intro" -> (Some(1), "Intro"). Accepts "01-", "01 ", "01. ", "1 - ", "01_".
/// Anything else is unnumbered and the whole stem is the title.
pub fn parse_track_name(stem: &str) -> (Option<u32>, String) {
    let digits: String = stem.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 4 {
        return (None, stem.to_string());
    }
    let rest = &stem[digits.len()..];
    let trimmed = rest.trim_start();
    let had_space = trimmed.len() != rest.len();
    let after_sep = match trimmed.chars().next() {
        Some('-' | '.') => trimmed[1..].trim_start(),
        // "01_Name" uses _ as the separator; "01 _Name" is a demo name (leading underscore)
        Some('_') if !had_space => trimmed[1..].trim_start(),
        _ if had_space => trimmed,
        _ => return (None, stem.to_string()),
    };
    if after_sep.is_empty() {
        return (None, stem.to_string());
    }
    (Some(digits.parse().unwrap()), after_sep.to_string())
}

fn list_dir(dir: &Path) -> Result<Vec<(String, PathBuf, bool)>> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).with_context(|| format!("reading {}", dir.display()))? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_hidden(&name) {
            continue;
        }
        let is_dir = entry.file_type()?.is_dir();
        out.push((name, entry.path(), is_dir));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn read_toml<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> Result<T> {
    if !path.exists() {
        return Ok(T::default());
    }
    let text = fs::read_to_string(path)?;
    toml::from_str(&text).with_context(|| format!("parsing {}", path.display()))
}

fn add_wavs(lib: &mut Local, dir: &Path, rel_prefix: &str, key: &AlbumKey) -> Result<usize> {
    let mut count = 0;
    for (name, path, is_dir) in list_dir(dir)? {
        if is_dir || !is_wav(&name) {
            continue;
        }
        let stem = &name[..name.len() - 4];
        let (number, title) = parse_track_name(&nfc(stem));
        let rel = nfc(&format!("{rel_prefix}{name}"));
        lib.tracks.insert(
            rel.clone(),
            LocalTrack { key: key.clone(), number, title, file: path },
        );
        count += 1;
    }
    Ok(count)
}

fn find_art(dir: &Path) -> Result<Option<LocalArt>> {
    for (name, path, is_dir) in list_dir(dir)? {
        if is_dir {
            continue;
        }
        let mime = match name.to_ascii_lowercase().as_str() {
            "cover.jpg" | "cover.jpeg" => "image/jpeg",
            "cover.png" => "image/png",
            _ => continue,
        };
        return Ok(Some(LocalArt { file: path, mime: mime.to_string() }));
    }
    Ok(None)
}

/// wip.txt: one link per line; blank lines and lines starting with # are skipped.
fn read_wip(path: &Path) -> Result<Option<Vec<String>>> {
    if !path.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    Ok(Some(
        text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect(),
    ))
}

pub fn scan(root: &Path) -> Result<Local> {
    // An unmounted drive must never look like an empty library.
    if !root.is_dir() {
        bail!(
            "library root {} is not available (drive unmounted or path wrong) – refusing to continue",
            root.display()
        );
    }
    fs::read_dir(root).with_context(|| format!("library root {} is not readable", root.display()))?;

    let mut lib = Local { wip: read_wip(&root.join("wip.txt"))?, ..Local::default() };

    for (name, path, is_dir) in list_dir(root)? {
        if !is_dir {
            continue;
        }
        let name = nfc(&name);
        if is_misc(&name) {
            let key = AlbumKey { artist: None, album: None };
            if add_wavs(&mut lib, &path, "misc/", &key)? > 0 {
                lib.albums.insert(key, LocalAlbum { meta: AlbumToml::default(), art: None });
            }
            continue;
        }
        let artist = name;
        for (sub, sub_path, sub_is_dir) in list_dir(&path)? {
            if !sub_is_dir {
                continue;
            }
            let sub = nfc(&sub);
            let toml_path = sub_path.join(".album.toml");
            let has_meta = !is_misc(&sub) && toml_path.exists();
            let (key, meta, art) = if is_misc(&sub) {
                (AlbumKey { artist: Some(artist.clone()), album: None }, AlbumToml::default(), None)
            } else {
                (
                    AlbumKey { artist: Some(artist.clone()), album: Some(sub.clone()) },
                    read_toml(&toml_path)?,
                    find_art(&sub_path)?,
                )
            };
            let prefix = format!("{artist}/{sub}/");
            // A folder with only a cover still counts: in an outbox it
            // updates the art of an album that's already on the site.
            // A folder with only a cover or only an .album.toml still counts: in an
            // outbox it updates an album that's already on the site.
            if add_wavs(&mut lib, &sub_path, &prefix, &key)? > 0 || art.is_some() || has_meta {
                lib.albums.insert(key, LocalAlbum { meta, art });
            }
        }
    }
    Ok(lib)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn track_names() {
        assert_eq!(parse_track_name("01-Intro"), (Some(1), "Intro".into()));
        assert_eq!(parse_track_name("02 Song"), (Some(2), "Song".into()));
        assert_eq!(parse_track_name("03. Another Song"), (Some(3), "Another Song".into()));
        assert_eq!(parse_track_name("1 - Title"), (Some(1), "Title".into()));
        assert_eq!(parse_track_name("04_Thing"), (Some(4), "Thing".into()));
        assert_eq!(parse_track_name("05- _Panda"), (Some(5), "_Panda".into()));
        assert_eq!(parse_track_name("05 _Panda"), (Some(5), "_Panda".into()));
        assert_eq!(parse_track_name("05__Panda"), (Some(5), "_Panda".into()));
        assert_eq!(parse_track_name("Demo"), (None, "Demo".into()));
        assert_eq!(parse_track_name("1979"), (None, "1979".into()));
        assert_eq!(parse_track_name("99"), (None, "99".into()));
        assert_eq!(parse_track_name("2nd Try"), (None, "2nd Try".into()));
        assert_eq!(parse_track_name("05-"), (None, "05-".into()));
    }

    fn touch(root: &Path, rel: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"x").unwrap();
    }

    #[test]
    fn scans_supported_layout_only() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        touch(r, "lllll/Album One/01-Intro.wav");
        touch(r, "lllll/Album One/02-Song.WAV");
        touch(r, "lllll/Album One/cover.jpg");
        touch(r, "lllll/Album One/stems/01-Intro-drums.wav");
        touch(r, "lllll/Album One/01-Intro.aif");
        touch(r, "lllll/Album One/._01-Intro.wav");
        touch(r, "lllll/Album One/session.logicx");
        fs::write(r.join("lllll/Album One/.album.toml"), "title = \"Working\"\nrelease_order = 2\nyear = 2027").unwrap();
        touch(r, "lllll/misc/Demo.wav");
        touch(r, "lllll/loose.wav");
        touch(r, "lllll/Empty Album/cover.png");
        touch(r, "XROSZ/Album Three/01-Demo.wav");
        touch(r, "misc/Untitled.wav");
        touch(r, "misc/nested/no.wav");
        touch(r, "root.wav");

        let lib = scan(r).unwrap();
        let paths: Vec<&str> = lib.tracks.keys().map(|s| s.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "XROSZ/Album Three/01-Demo.wav",
                "lllll/Album One/01-Intro.wav",
                "lllll/Album One/02-Song.WAV",
                "lllll/misc/Demo.wav",
                "misc/Untitled.wav",
            ]
        );
        let k = AlbumKey { artist: Some("lllll".into()), album: Some("Album One".into()) };
        let album = &lib.albums[&k];
        assert_eq!(album.meta.title.as_deref(), Some("Working"));
        assert_eq!(album.meta.release_order, Some(2));
        assert_eq!(album.art.as_ref().unwrap().mime, "image/jpeg");
        let empty = &lib.albums[&AlbumKey { artist: Some("lllll".into()), album: Some("Empty Album".into()) }];
        assert!(empty.art.is_some(), "cover-only folder is kept as an album");
        assert!(!lib.tracks.keys().any(|p| p.starts_with("lllll/Empty Album/")));
        let t = &lib.tracks["lllll/misc/Demo.wav"];
        assert_eq!(t.key, AlbumKey { artist: Some("lllll".into()), album: None });
        assert_eq!(t.number, None);
        let t = &lib.tracks["misc/Untitled.wav"];
        assert_eq!(t.key, AlbumKey { artist: None, album: None });
    }

    #[test]
    fn missing_root_is_an_error_not_empty() {
        let err = scan(Path::new("/definitely/not/mounted/demos")).unwrap_err();
        assert!(err.to_string().contains("not available"));
    }

    #[test]
    fn paths_are_nfc() {
        let dir = tempfile::tempdir().unwrap();
        // "é" decomposed (NFD), as macOS may report it
        touch(dir.path(), "Cafe\u{301}/misc/Re\u{301}ve.wav");
        let lib = scan(dir.path()).unwrap();
        assert!(lib.tracks.contains_key("Caf\u{e9}/misc/R\u{e9}ve.wav"));
    }
}
