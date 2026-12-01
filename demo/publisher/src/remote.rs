//! Where encrypted objects are stored: Cloudflare R2 (S3 API) or a local
//! directory (for testing the whole system without Cloudflare).

use anyhow::{Context, Result, bail};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

pub const CACHE_IMMUTABLE: &str = "public, max-age=31536000, immutable";
pub const CACHE_MANIFEST: &str = "no-cache";

pub trait Remote {
    fn get(&self, key: &str) -> Result<Option<Vec<u8>>>;
    fn put(&self, key: &str, body: &[u8], cache_control: &str) -> Result<()>;
    fn delete(&self, key: &str) -> Result<()>;
    fn describe(&self) -> String;
}

pub struct DirRemote {
    pub root: PathBuf,
}

impl Remote for DirRemote {
    fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        let p = self.root.join(key);
        if !p.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read(p)?))
    }

    fn put(&self, key: &str, body: &[u8], _cache_control: &str) -> Result<()> {
        let p = self.root.join(key);
        fs::create_dir_all(p.parent().unwrap())?;
        let tmp = p.with_extension("tmp");
        fs::write(&tmp, body)?;
        fs::rename(tmp, p)?; // atomic replace, like an R2 PUT
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<()> {
        let p = self.root.join(key);
        if p.exists() {
            fs::remove_file(p)?;
        }
        Ok(())
    }

    fn describe(&self) -> String {
        format!("dir {}", self.root.display())
    }
}

pub struct R2Remote {
    bucket: rusty_s3::Bucket,
    creds: rusty_s3::Credentials,
    agent: ureq::Agent,
}

const SIGN_TTL: Duration = Duration::from_secs(600);

impl R2Remote {
    pub fn new(account_id: &str, bucket: &str, access_key_id: &str, secret_access_key: &str) -> Result<R2Remote> {
        let endpoint = format!("https://{account_id}.r2.cloudflarestorage.com").parse()?;
        let bucket = rusty_s3::Bucket::new(endpoint, rusty_s3::UrlStyle::Path, bucket.to_string(), "auto")
            .context("invalid R2 bucket config")?;
        let agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        Ok(R2Remote { bucket, creds: rusty_s3::Credentials::new(access_key_id, secret_access_key), agent })
    }
}

impl Remote for R2Remote {
    fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        use rusty_s3::S3Action;
        let url = self.bucket.get_object(Some(&self.creds), key).sign(SIGN_TTL);
        let mut resp = self.agent.get(url.as_str()).call().context("R2 GET")?;
        match resp.status().as_u16() {
            200 => Ok(Some(resp.body_mut().with_config().limit(1 << 30).read_to_vec()?)),
            404 => Ok(None),
            s => bail!("R2 GET {key} failed: HTTP {s}"),
        }
    }

    fn put(&self, key: &str, body: &[u8], cache_control: &str) -> Result<()> {
        use rusty_s3::S3Action;
        let url = self.bucket.put_object(Some(&self.creds), key).sign(SIGN_TTL);
        let resp = self
            .agent
            .put(url.as_str())
            .header("Content-Type", "application/octet-stream")
            .header("Cache-Control", cache_control)
            .send(body)
            .context("R2 PUT")?;
        match resp.status().as_u16() {
            200 => Ok(()),
            s => bail!("R2 PUT {key} failed: HTTP {s}"),
        }
    }

    fn delete(&self, key: &str) -> Result<()> {
        use rusty_s3::S3Action;
        let url = self.bucket.delete_object(Some(&self.creds), key).sign(SIGN_TTL);
        let resp = self.agent.delete(url.as_str()).call().context("R2 DELETE")?;
        match resp.status().as_u16() {
            200 | 204 | 404 => Ok(()),
            s => bail!("R2 DELETE {key} failed: HTTP {s}"),
        }
    }

    fn describe(&self) -> String {
        format!("R2 bucket {}", self.bucket.name())
    }
}
