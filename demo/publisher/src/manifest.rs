//! The library manifest: the only description of the library the website sees.
//! Stored encrypted. Already in display order, so the player just renders it.
//! Shape mirrored in web/src/lib/types.ts.

use crate::scan::AlbumKey;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MANIFEST_VERSION: u32 = 1;
pub const UNKNOWN_ARTIST: &str = "Unknown Artist";
pub const MISC_ALBUM: &str = "Misc";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObjRef {
    pub id: String,
    pub mime: String,
    /// plaintext size in bytes
    pub size: u64,
    /// plaintext sha256
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Track {
    /// normalized path relative to the library root; the track's identity
    pub path: String,
    pub number: Option<u32>,
    pub title: String,
    pub duration: f64,
    /// playback window (seconds) skipping leading/trailing silence; None = file start/end
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<f64>,
    /// sha256 of the source WAV, for change detection
    pub wav_sha256: String,
    pub audio: ObjRef,
    /// "vNN-<title>" file paired with this track (number NN): same song with vocals.
    /// Its own path/hash stay separate, so it publishes and changes independently.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vocal: Option<Box<Track>>,
}

/// "v01- Shklarp" / "v1 Shklarp" -> Some(1): this file is the vocal version of track 1.
pub fn vocal_of(title: &str) -> Option<u32> {
    let rest = title.strip_prefix('v').or_else(|| title.strip_prefix('V'))?;
    crate::scan::parse_track_name(rest).0
}

/// Moves each "vNN" track onto the album's track NN as its vocal version.
/// A "vNN" without a partner (or a second one for the same NN) stays a normal track.
fn pair_vocals(tracks: Vec<Track>) -> Vec<Track> {
    let (vocals, mut mains): (Vec<Track>, Vec<Track>) = tracks.into_iter().partition(|t| {
        t.vocal.is_none() && vocal_of(&t.title).is_some()
    });
    let mut loose = Vec::new();
    for v in vocals {
        let n = vocal_of(&v.title);
        match mains.iter_mut().find(|m| m.number == n && m.vocal.is_none() && vocal_of(&m.title).is_none()) {
            Some(m) => m.vocal = Some(Box::new(v)),
            None => loose.push(v),
        }
    }
    mains.extend(loose);
    mains
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Album {
    /// directory name; None = misc grouping
    pub dir: Option<String>,
    pub title: String,
    pub year: Option<i32>,
    pub release_order: Option<i64>,
    pub art: Option<ObjRef>,
    /// track names by position, for numbers that have no audio yet
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tracklist: Vec<String>,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Artist {
    /// directory name; None = top-level misc
    pub dir: Option<String>,
    pub name: String,
    pub albums: Vec<Album>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub artists: Vec<Artist>,
    /// Work-in-progress video links (unlisted YouTube cuts) from the library's wip.txt.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub wip: Vec<String>,
}

impl Default for Manifest {
    fn default() -> Self {
        Manifest { version: MANIFEST_VERSION, artists: Vec::new(), wip: Vec::new() }
    }
}

/// Album-level data, independent of its tracks.
#[derive(Debug, Clone, PartialEq)]
pub struct AlbumInfo {
    pub title: Option<String>,
    pub year: Option<i32>,
    pub release_order: Option<i64>,
    pub art: Option<ObjRef>,
    pub tracklist: Vec<String>,
}

/// Flat, unordered form used while reconciling.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct State {
    pub albums: BTreeMap<AlbumKey, AlbumInfo>,
    pub tracks: BTreeMap<String, (AlbumKey, Track)>,
    pub wip: Vec<String>,
}

impl Manifest {
    pub fn to_state(&self) -> State {
        let mut st = State { wip: self.wip.clone(), ..State::default() };
        for artist in &self.artists {
            for album in &artist.albums {
                let key = AlbumKey { artist: artist.dir.clone(), album: album.dir.clone() };
                let title = match &album.dir {
                    Some(dir) if &album.title != dir => Some(album.title.clone()),
                    _ => None,
                };
                st.albums.insert(
                    key.clone(),
                    AlbumInfo {
                        title,
                        year: album.year,
                        release_order: album.release_order,
                        art: album.art.clone(),
                        tracklist: album.tracklist.clone(),
                    },
                );
                for t in &album.tracks {
                    let mut main = t.clone();
                    if let Some(v) = main.vocal.take() {
                        st.tracks.insert(v.path.clone(), (key.clone(), *v));
                    }
                    st.tracks.insert(t.path.clone(), (key.clone(), main));
                }
            }
        }
        st
    }

    pub fn object_ids(&self) -> std::collections::BTreeSet<String> {
        let mut ids = std::collections::BTreeSet::new();
        for artist in &self.artists {
            for album in &artist.albums {
                if let Some(art) = &album.art {
                    ids.insert(art.id.clone());
                }
                for t in &album.tracks {
                    ids.insert(t.audio.id.clone());
                    if let Some(v) = &t.vocal {
                        ids.insert(v.audio.id.clone());
                    }
                }
            }
        }
        ids
    }

    pub fn track_count(&self) -> usize {
        self.artists.iter().flat_map(|a| &a.albums).map(|a| a.tracks.len()).sum()
    }
}

/// Sort key: case-insensitive, ignoring the leading underscore that marks a demo name.
fn fold(s: &str) -> String {
    s.trim_start_matches('_').to_lowercase()
}

/// Deterministic order:
/// - artists: alphabetical (case-insensitive), top-level misc last
/// - albums:  release_order (unset last), then title, then the artist's misc last
/// - tracks:  numbered by number, then unnumbered by title; path breaks ties
impl State {
    pub fn to_manifest(&self) -> Manifest {
        let mut by_artist: BTreeMap<Option<String>, Vec<Album>> = BTreeMap::new();
        for (key, info) in &self.albums {
            let tracks: Vec<Track> = self
                .tracks
                .values()
                .filter(|(k, _)| k == key)
                .map(|(_, t)| t.clone())
                .collect();
            if tracks.is_empty() {
                continue;
            }
            let mut tracks = pair_vocals(tracks);
            tracks.sort_by(|a, b| {
                let rank = |t: &Track| (t.number.is_none(), t.number.unwrap_or(0));
                rank(a)
                    .cmp(&rank(b))
                    .then_with(|| fold(&a.title).cmp(&fold(&b.title)))
                    .then_with(|| a.path.cmp(&b.path))
            });
            let title = match (&info.title, &key.album) {
                (Some(t), _) => t.clone(),
                (None, Some(dir)) => dir.clone(),
                (None, None) => MISC_ALBUM.to_string(),
            };
            by_artist.entry(key.artist.clone()).or_default().push(Album {
                dir: key.album.clone(),
                title,
                year: info.year,
                release_order: info.release_order,
                art: info.art.clone(),
                tracklist: info.tracklist.clone(),
                tracks,
            });
        }

        let mut artists: Vec<Artist> = by_artist
            .into_iter()
            .map(|(dir, mut albums)| {
                albums.sort_by(|a, b| {
                    let rank = |al: &Album| (al.dir.is_none(), al.release_order.is_none(), al.release_order.unwrap_or(0));
                    rank(a)
                        .cmp(&rank(b))
                        .then_with(|| fold(&a.title).cmp(&fold(&b.title)))
                        .then_with(|| a.dir.cmp(&b.dir))
                });
                let name = dir.clone().unwrap_or_else(|| UNKNOWN_ARTIST.to_string());
                Artist { dir, name, albums }
            })
            .collect();

        artists.sort_by(|a, b| {
            a.dir
                .is_none()
                .cmp(&b.dir.is_none())
                .then_with(|| fold(&a.name).cmp(&fold(&b.name)))
                .then_with(|| a.dir.cmp(&b.dir))
        });

        Manifest { version: MANIFEST_VERSION, artists, wip: self.wip.clone() }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn obj(id: &str) -> ObjRef {
        ObjRef { id: id.into(), mime: "audio/mpeg".into(), size: 1, sha256: id.into() }
    }

    pub fn track(path: &str, number: Option<u32>, title: &str) -> Track {
        Track {
            path: path.into(),
            number,
            title: title.into(),
            duration: 1.0,
            start: None,
            end: None,
            wav_sha256: format!("wav-{path}"),
            audio: obj(&format!("id-{path}")),
            vocal: None,
        }
    }

    #[test]
    fn vocal_versions_pair_with_their_track() {
        assert_eq!(vocal_of("v01- Shklarp"), Some(1));
        assert_eq!(vocal_of("v1 Shklarp"), Some(1));
        assert_eq!(vocal_of("Vibes"), None);
        assert_eq!(vocal_of("v01"), None);

        let k = key(Some("XROSZ"), Some("Shklarp"));
        let mut st = State::default();
        st.albums.insert(k.clone(), info(None, None));
        for t in [
            track("XROSZ/Shklarp/01- Shklarp.wav", Some(1), "Shklarp"),
            track("XROSZ/Shklarp/v01- Shklarp.wav", None, "v01- Shklarp"),
            track("XROSZ/Shklarp/02-B.wav", Some(2), "B"),
            track("XROSZ/Shklarp/04-v02- B.wav", Some(4), "v02- B"),
            track("XROSZ/Shklarp/v09- Lonely.wav", None, "v09- Lonely"),
        ] {
            st.tracks.insert(t.path.clone(), (k.clone(), t));
        }
        let m = st.to_manifest();
        let album = &m.artists[0].albums[0];
        let titles: Vec<&str> = album.tracks.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, vec!["Shklarp", "B", "v09- Lonely"], "unpaired v-track stays a track");
        assert_eq!(album.tracks[0].vocal.as_ref().unwrap().path, "XROSZ/Shklarp/v01- Shklarp.wav");
        assert_eq!(album.tracks[1].vocal.as_ref().unwrap().path, "XROSZ/Shklarp/04-v02- B.wav");
        assert_eq!(m.object_ids().len(), 5, "vocal audio stays referenced");
        // flat state keeps every file as its own entry, and round-trips
        assert_eq!(m.to_state().tracks.len(), 5);
        assert_eq!(m.to_state().to_manifest(), m);
    }

    fn key(artist: Option<&str>, album: Option<&str>) -> AlbumKey {
        AlbumKey { artist: artist.map(Into::into), album: album.map(Into::into) }
    }

    fn info(order: Option<i64>, title: Option<&str>) -> AlbumInfo {
        AlbumInfo { title: title.map(Into::into), year: None, release_order: order, art: None, tracklist: vec![] }
    }

    fn sample_state() -> State {
        let mut st = State::default();
        let albums = [
            (key(Some("XROSZ"), Some("Album Three")), info(None, None)),
            (key(Some("lllll"), Some("Zeta")), info(Some(1), None)),
            (key(Some("lllll"), Some("Alpha")), info(None, Some("Working Title"))),
            (key(Some("lllll"), Some("Beta")), info(Some(2), None)),
            (key(Some("lllll"), None), info(None, None)),
            (key(Some("Aardvark"), Some("A")), info(None, None)),
            (key(Some("reset memory"), Some("Album Two")), info(None, None)),
            (key(None, None), info(None, None)),
        ];
        for (k, i) in albums {
            st.albums.insert(k, i);
        }
        let tracks = [
            (key(Some("XROSZ"), Some("Album Three")), track("XROSZ/Album Three/01-Demo.wav", Some(1), "Demo")),
            (key(Some("lllll"), Some("Zeta")), track("lllll/Zeta/b.wav", None, "b")),
            (key(Some("lllll"), Some("Zeta")), track("lllll/Zeta/10-Ten.wav", Some(10), "Ten")),
            (key(Some("lllll"), Some("Zeta")), track("lllll/Zeta/A.wav", None, "A")),
            (key(Some("lllll"), Some("Zeta")), track("lllll/Zeta/02-Two.wav", Some(2), "Two")),
            (key(Some("lllll"), Some("Alpha")), track("lllll/Alpha/x.wav", None, "x")),
            (key(Some("lllll"), Some("Beta")), track("lllll/Beta/x.wav", None, "x")),
            (key(Some("lllll"), None), track("lllll/misc/Demo.wav", None, "Demo")),
            (key(Some("Aardvark"), Some("A")), track("Aardvark/A/x.wav", None, "x")),
            (key(Some("reset memory"), Some("Album Two")), track("reset memory/Album Two/01-T.wav", Some(1), "T")),
            (key(None, None), track("misc/Untitled.wav", None, "Untitled")),
        ];
        for (k, t) in tracks {
            st.tracks.insert(t.path.clone(), (k, t));
        }
        st
    }

    #[test]
    fn ordering() {
        let m = sample_state().to_manifest();
        let artists: Vec<&str> = m.artists.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(artists, vec!["Aardvark", "lllll", "reset memory", "XROSZ", UNKNOWN_ARTIST]);

        let lllll: Vec<&str> = m.artists[1].albums.iter().map(|a| a.title.as_str()).collect();
        assert_eq!(lllll, vec!["Zeta", "Beta", "Working Title", MISC_ALBUM]);

        let zeta: Vec<&str> = m.artists[1].albums[0].tracks.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(zeta, vec!["Two", "Ten", "A", "b"]);
    }

    #[test]
    fn deterministic_regardless_of_insertion() {
        let a = sample_state().to_manifest();
        let mut st = sample_state();
        let tracks: Vec<_> = st.tracks.clone().into_iter().rev().collect();
        st.tracks.clear();
        for (k, v) in tracks {
            st.tracks.insert(k, v);
        }
        assert_eq!(a, st.to_manifest());
    }

    #[test]
    fn state_roundtrip() {
        let m = sample_state().to_manifest();
        let back = m.to_state().to_manifest();
        assert_eq!(m, back);
    }

    #[test]
    fn albums_without_tracks_are_dropped() {
        let mut st = sample_state();
        st.albums.insert(key(Some("Ghost"), Some("Nothing")), info(None, None));
        let m = st.to_manifest();
        assert!(m.artists.iter().all(|a| a.name != "Ghost"));
    }
}
