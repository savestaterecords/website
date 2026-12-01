//! WAV hashing and MP3 transcoding, both cached under `cache_dir`
//! (never inside the library). Source WAVs are only ever read.

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

/// Bump when encoder settings change so cached MP3s are rebuilt.
pub const ENCODE_PROFILE: &str = "mp3-cbr256-v1";

/// Silence trimming for playback (the stored MP3 itself is never cut).
/// Bump TRIM_PROFILE when these change so cached trim points are recomputed.
pub const TRIM_PROFILE: &str = "trim-v1";
const SILENCE_DB: i32 = -50;
const SILENCE_MIN_SECS: f64 = 0.5;
const PAD_BEFORE: f64 = 0.25;
const PAD_AFTER: f64 = 0.5;

/// Playback window inside the file; None = from the start / to the end.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct Trim {
    pub start: Option<f64>,
    pub end: Option<f64>,
}

/// Turns detected silences (start, end-or-EOF) into a playback window.
/// Only silence touching the very beginning or end of the file counts.
pub fn trim_points(silences: &[(f64, Option<f64>)], duration: f64) -> Trim {
    let mut trim = Trim::default();
    if let Some(&(s, Some(e))) = silences.first()
        && s <= 0.05 && e - PAD_BEFORE > 0.0 {
            trim.start = Some(round(e - PAD_BEFORE));
        }
    if let Some(&(s, e)) = silences.last() {
        let reaches_end = e.is_none_or(|e| e >= duration - 0.05);
        if reaches_end && s + PAD_AFTER < duration {
            trim.end = Some(round(s + PAD_AFTER));
        }
    }
    // an entirely silent file, or windows that cross: play it whole
    if let (Some(a), Some(b)) = (trim.start, trim.end)
        && b - a < 1.0 {
            return Trim::default();
        }
    if silences.len() == 1 && silences[0].0 <= 0.05 && silences[0].1.is_none_or(|e| e >= duration - 0.05) {
        return Trim::default();
    }
    trim
}

fn round(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WavEntry {
    size: u64,
    mtime_ns: u128,
    sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mp3Entry {
    pub file: String,
    pub sha256: String,
    pub size: u64,
    pub duration: f64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Index {
    #[serde(default)]
    wav: BTreeMap<String, WavEntry>,
    #[serde(default)]
    mp3: BTreeMap<String, Mp3Entry>,
    #[serde(default)]
    trim: BTreeMap<String, Trim>,
}

pub struct Cache {
    dir: PathBuf,
    index: Index,
}

/// Converts a WAV into an MP3 at `out`, returning its duration in seconds.
pub trait Transcoder {
    fn transcode(&self, wav: &Path, out: &Path) -> Result<f64>;
    /// Silent stretches as (start, end); end None = runs to the end of the file.
    fn silences(&self, audio: &Path) -> Result<Vec<(f64, Option<f64>)>>;
}

pub struct Ffmpeg;

impl Transcoder for Ffmpeg {
    fn transcode(&self, wav: &Path, out: &Path) -> Result<f64> {
        // No filters, no normalization: decode -> LAME CBR 256k.
        // Tags are stripped here; the player writes ID3 tags at download time,
        // so metadata edits never require re-encoding.
        let status = Command::new("ffmpeg")
            .args(["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i"])
            .arg(wav)
            .args([
                "-map", "0:a:0",
                "-map_metadata", "-1",
                "-codec:a", "libmp3lame",
                "-b:a", "256k",
                "-id3v2_version", "0",
                "-write_id3v1", "0",
                "-f", "mp3",
            ])
            .arg(out)
            .status()
            .context("running ffmpeg (is it installed and on PATH?)")?;
        if !status.success() {
            bail!("ffmpeg failed on {}", wav.display());
        }
        let probe = Command::new("ffprobe")
            .args(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"])
            .arg(out)
            .output()
            .context("running ffprobe")?;
        let text = String::from_utf8_lossy(&probe.stdout);
        text.trim().parse::<f64>().with_context(|| format!("ffprobe gave no duration for {}", out.display()))
    }

    fn silences(&self, audio: &Path) -> Result<Vec<(f64, Option<f64>)>> {
        let out = Command::new("ffmpeg")
            .args(["-nostdin", "-hide_banner", "-nostats", "-i"])
            .arg(audio)
            .args(["-af", &format!("silencedetect=noise={SILENCE_DB}dB:d={SILENCE_MIN_SECS}"), "-f", "null", "-"])
            .output()
            .context("running ffmpeg silencedetect")?;
        if !out.status.success() {
            bail!("ffmpeg silencedetect failed on {}", audio.display());
        }
        Ok(parse_silences(&String::from_utf8_lossy(&out.stderr)))
    }
}

fn parse_silences(log: &str) -> Vec<(f64, Option<f64>)> {
    let num = |line: &str, key: &str| -> Option<f64> {
        let rest = &line[line.find(key)? + key.len()..];
        rest.split_whitespace().next()?.parse().ok()
    };
    let mut out: Vec<(f64, Option<f64>)> = Vec::new();
    for line in log.lines() {
        if let Some(s) = num(line, "silence_start: ") {
            out.push((s.max(0.0), None));
        } else if let Some(e) = num(line, "silence_end: ")
            && let Some(last) = out.last_mut() {
                last.1 = Some(e);
            }
    }
    out
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let mut f = fs::File::open(path).with_context(|| format!("opening {}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

impl Cache {
    pub fn open(dir: &Path) -> Result<Cache> {
        fs::create_dir_all(dir.join("mp3")).with_context(|| format!("creating cache dir {}", dir.display()))?;
        let index_path = dir.join("index.json");
        let index = if index_path.exists() {
            serde_json::from_slice(&fs::read(&index_path)?).unwrap_or_default()
        } else {
            Index::default()
        };
        Ok(Cache { dir: dir.to_path_buf(), index })
    }

    pub fn save(&self) -> Result<()> {
        let tmp = self.dir.join("index.json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self.index)?)?;
        fs::rename(tmp, self.dir.join("index.json"))?;
        Ok(())
    }

    /// Content hash of a WAV; re-hashed only if size or mtime changed.
    pub fn wav_sha256(&mut self, path: &Path) -> Result<String> {
        let meta = fs::metadata(path).with_context(|| format!("reading {}", path.display()))?;
        let size = meta.len();
        let mtime_ns = meta.modified()?.duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let key = path.to_string_lossy().to_string();
        if let Some(e) = self.index.wav.get(&key)
            && e.size == size && e.mtime_ns == mtime_ns {
                return Ok(e.sha256.clone());
            }
        let sha256 = sha256_file(path)?;
        self.index.wav.insert(key, WavEntry { size, mtime_ns, sha256: sha256.clone() });
        Ok(sha256)
    }

    /// Returns the cached MP3 for this WAV content, transcoding if needed.
    pub fn mp3(&mut self, wav: &Path, wav_sha256: &str, tx: &dyn Transcoder) -> Result<(Mp3Entry, PathBuf)> {
        let key = format!("{wav_sha256}-{ENCODE_PROFILE}");
        if let Some(e) = self.index.mp3.get(&key) {
            let p = self.dir.join(&e.file);
            if p.exists() {
                return Ok((e.clone(), p));
            }
        }
        let file = format!("mp3/{key}.mp3");
        let out = self.dir.join(&file);
        let tmp = self.dir.join(format!("mp3/{key}.tmp.mp3"));
        let duration = tx.transcode(wav, &tmp)?;
        fs::rename(&tmp, &out)?;
        let entry = Mp3Entry { file, sha256: sha256_file(&out)?, size: fs::metadata(&out)?.len(), duration };
        self.index.mp3.insert(key, entry.clone());
        self.save()?;
        Ok((entry, out))
    }

    /// Playback window for an MP3, cached by its content hash.
    pub fn trim(&mut self, mp3: &Mp3Entry, tx: &dyn Transcoder) -> Result<Trim> {
        let key = format!("{}-{TRIM_PROFILE}", mp3.sha256);
        if let Some(t) = self.index.trim.get(&key) {
            return Ok(*t);
        }
        let t = trim_points(&tx.silences(&self.dir.join(&mp3.file))?, mp3.duration);
        self.index.trim.insert(key, t);
        self.save()?;
        Ok(t)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::cell::Cell;

    /// Copies the WAV bytes as the "MP3" and counts calls.
    pub struct FakeTranscoder {
        pub calls: Cell<usize>,
    }

    impl Transcoder for FakeTranscoder {
        fn transcode(&self, wav: &Path, out: &Path) -> Result<f64> {
            self.calls.set(self.calls.get() + 1);
            let mut bytes = b"MP3:".to_vec();
            bytes.extend(fs::read(wav)?);
            fs::write(out, bytes)?;
            Ok(12.5)
        }

        fn silences(&self, _audio: &Path) -> Result<Vec<(f64, Option<f64>)>> {
            Ok(vec![(0.0, Some(2.0)), (10.0, None)])
        }
    }

    #[test]
    fn trim_windows() {
        // leading + trailing silence
        assert_eq!(trim_points(&[(0.0, Some(3.0)), (60.0, None)], 64.0), Trim { start: Some(2.75), end: Some(60.5) });
        // silence in the middle only: untouched
        assert_eq!(trim_points(&[(20.0, Some(22.0))], 64.0), Trim::default());
        // trailing silence that ends exactly at EOF
        assert_eq!(trim_points(&[(55.0, Some(64.0))], 64.0), Trim { start: None, end: Some(55.5) });
        // entirely silent
        assert_eq!(trim_points(&[(0.0, None)], 10.0), Trim::default());
        assert_eq!(trim_points(&[], 10.0), Trim::default());
    }

    #[test]
    fn parses_ffmpeg_log() {
        let log = "[silencedetect @ 0x1] silence_start: -0.00125\n\
                   [silencedetect @ 0x1] silence_end: 2.0151 | silence_duration: 2.0163\n\
                   size=N/A time=00:00:07.00\n\
                   [silencedetect @ 0x1] silence_start: 5.012\n";
        assert_eq!(parse_silences(log), vec![(0.0, Some(2.0151)), (5.012, None)]);
    }

    #[test]
    fn transcodes_once_per_content() {
        let lib = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();
        let wav = lib.path().join("a.wav");
        fs::write(&wav, b"one").unwrap();
        let tx = FakeTranscoder { calls: Cell::new(0) };

        let mut cache = Cache::open(cache_dir.path()).unwrap();
        let h1 = cache.wav_sha256(&wav).unwrap();
        cache.mp3(&wav, &h1, &tx).unwrap();
        cache.mp3(&wav, &h1, &tx).unwrap();
        assert_eq!(tx.calls.get(), 1);

        // survives reopening
        cache.save().unwrap();
        let mut cache = Cache::open(cache_dir.path()).unwrap();
        let h1b = cache.wav_sha256(&wav).unwrap();
        assert_eq!(h1, h1b);
        cache.mp3(&wav, &h1b, &tx).unwrap();
        assert_eq!(tx.calls.get(), 1);

        // content change -> new hash -> new transcode
        fs::write(&wav, b"two!").unwrap();
        let h2 = cache.wav_sha256(&wav).unwrap();
        assert_ne!(h1, h2);
        cache.mp3(&wav, &h2, &tx).unwrap();
        assert_eq!(tx.calls.get(), 2);

        // source untouched
        assert_eq!(fs::read(&wav).unwrap(), b"two!");
    }

    #[test]
    #[ignore = "needs ffmpeg"]
    fn real_ffmpeg() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("tone.wav");
        let st = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ar", "44100"])
            .arg(&wav)
            .status()
            .unwrap();
        assert!(st.success());
        let out = dir.path().join("tone.mp3");
        let d = Ffmpeg.transcode(&wav, &out).unwrap();
        assert!((d - 3.0).abs() < 0.1, "duration {d}");
        let bytes = fs::read(&out).unwrap();
        assert_ne!(&bytes[..3], b"ID3", "no ID3 tag expected");
    }

    #[test]
    #[ignore = "needs ffmpeg"]
    fn real_silence_detection() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("padded.wav");
        let st = Command::new("ffmpeg")
            .args(["-loglevel", "error",
                "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=3",
                "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2",
                "-filter_complex", "[0][1][2]concat=n=3:v=0:a=1"])
            .arg(&wav)
            .status()
            .unwrap();
        assert!(st.success());
        let mp3 = dir.path().join("padded.mp3");
        let d = Ffmpeg.transcode(&wav, &mp3).unwrap();
        let t = trim_points(&Ffmpeg.silences(&mp3).unwrap(), d);
        let (s, e) = (t.start.unwrap(), t.end.unwrap());
        assert!((s - 1.75).abs() < 0.15, "start {s}");
        assert!((e - 5.5).abs() < 0.15, "end {e}");
    }
}
