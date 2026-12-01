//! Local configuration. Everything lives in one directory:
//!   $DEMOS_HOME (default ~/.config/demos)/
//!     config.toml        library_root, cache_dir, site_url, remote
//!     secret             the library secret (base64url), mode 0600
//!     credentials.toml   R2 S3 access key, mode 0600 (only for remote = "r2")
//! Relative paths in config.toml are resolved against that directory.

use crate::crypto::Secret;
use crate::remote::{DirRemote, R2Remote, Remote};
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct R2Config {
    pub account_id: String,
    pub bucket: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    library_root: PathBuf,
    cache_dir: Option<PathBuf>,
    site_url: String,
    /// "r2" or "dir:<path>"
    remote: String,
    r2: Option<R2Config>,
    /// library_root holds only what's being sent, not the whole library
    #[serde(default)]
    outbox: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Credentials {
    access_key_id: String,
    secret_access_key: String,
}

pub struct Config {
    pub home: PathBuf,
    pub library_root: PathBuf,
    pub cache_dir: PathBuf,
    pub site_url: String,
    pub outbox: bool,
    remote: String,
    r2: Option<R2Config>,
}

pub const TEMPLATE: &str = r#"# demos publisher config. Relative paths resolve against this file's directory.

# The demos folder on your audio drive.
library_root = "/path/to/demos"

# Transcoded MP3s and hashes. Must be outside library_root.
# cache_dir = "cache"

site_url = "https://demo.savestate.fm"

# true = library_root is a drop folder holding only what you're sending:
#   - "05.wav" in an album folder replaces that album's track 05, keeping its title
#   - albums without .album.toml / cover keep the site's metadata and art
#   - only `demos publish` runs (prune/sync would delete everything not in the folder)
# outbox = true

# "r2" for Cloudflare R2 (needs [r2] and credentials.toml), or "dir:<path>" for local testing.
remote = "r2"

[r2]
account_id = "YOUR_CLOUDFLARE_ACCOUNT_ID"
bucket = "savestate-demos"
"#;

pub fn home() -> Result<PathBuf> {
    if let Ok(h) = std::env::var("DEMOS_HOME") {
        return Ok(PathBuf::from(h));
    }
    let home = dirs::home_dir().context("no home directory")?;
    Ok(home.join(".config").join("demos"))
}

fn resolve(base: &Path, p: &Path) -> PathBuf {
    if p.is_absolute() { p.to_path_buf() } else { base.join(p) }
}

#[cfg(unix)]
fn write_private(path: &Path, contents: &str) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .with_context(|| format!("creating {}", path.display()))?;
    f.write_all(contents.as_bytes())?;
    Ok(())
}

#[cfg(not(unix))]
fn write_private(path: &Path, contents: &str) -> Result<()> {
    fs::write(path, contents)?;
    Ok(())
}

/// Creates the config dir, a template config, and the secret if missing.
/// Never overwrites an existing secret.
pub fn init(home: &Path) -> Result<Secret> {
    fs::create_dir_all(home)?;
    let cfg = home.join("config.toml");
    if !cfg.exists() {
        fs::write(&cfg, TEMPLATE)?;
        eprintln!("wrote {} – edit it before publishing", cfg.display());
    }
    let secret_path = home.join("secret");
    if secret_path.exists() {
        return load_secret(home);
    }
    let secret = Secret::generate()?;
    write_private(&secret_path, &format!("{}\n", secret.to_base64url()))?;
    eprintln!("generated new library secret at {}", secret_path.display());
    Ok(secret)
}

pub fn load_secret(home: &Path) -> Result<Secret> {
    let p = home.join("secret");
    let text = fs::read_to_string(&p)
        .with_context(|| format!("no library secret at {} – run `demos init`", p.display()))?;
    Secret::from_base64url(&text)
}

impl Config {
    pub fn load(home: &Path) -> Result<Config> {
        let p = home.join("config.toml");
        let text = fs::read_to_string(&p).with_context(|| format!("no config at {} – run `demos init`", p.display()))?;
        let raw: RawConfig = toml::from_str(&text).with_context(|| format!("parsing {}", p.display()))?;
        let library_root = resolve(home, &raw.library_root);
        let cache_dir = resolve(home, raw.cache_dir.as_deref().unwrap_or(Path::new("cache")));
        if cache_dir.starts_with(&library_root) {
            bail!("cache_dir must be outside library_root");
        }
        Ok(Config {
            home: home.to_path_buf(),
            library_root,
            cache_dir,
            site_url: raw.site_url.trim_end_matches('/').to_string(),
            outbox: raw.outbox,
            remote: raw.remote,
            r2: raw.r2,
        })
    }

    pub fn share_url(&self, secret: &Secret) -> String {
        // Secret as the path, not a #fragment: "#" links can't be sent in Instagram DMs.
        format!("{}/{}", self.site_url, secret.to_base64url())
    }

    pub fn remote(&self) -> Result<Box<dyn Remote>> {
        if let Some(path) = self.remote.strip_prefix("dir:") {
            let root = resolve(&self.home, Path::new(path));
            fs::create_dir_all(&root)?;
            return Ok(Box::new(DirRemote { root }));
        }
        if self.remote != "r2" {
            bail!("remote must be \"r2\" or \"dir:<path>\"");
        }
        let r2 = self.r2.as_ref().context("remote = \"r2\" needs an [r2] section")?;
        let (id, key) = match (std::env::var("DEMOS_R2_ACCESS_KEY_ID"), std::env::var("DEMOS_R2_SECRET_ACCESS_KEY")) {
            (Ok(a), Ok(b)) => (a, b),
            _ => {
                let p = self.home.join("credentials.toml");
                let text = fs::read_to_string(&p).with_context(|| format!("no R2 credentials at {}", p.display()))?;
                let c: Credentials = toml::from_str(&text)?;
                (c.access_key_id, c.secret_access_key)
            }
        };
        Ok(Box::new(R2Remote::new(&r2.account_id, &r2.bucket, &id, &key)?))
    }
}
