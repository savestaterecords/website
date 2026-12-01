//! Encrypted object format shared with the web player (web/src/lib/crypto.ts).
//!
//! Every stored object (audio, artwork, manifest) is:
//!
//!   header (32 bytes) = "SSD1" | chunk_size u32 BE | plaintext_len u64 BE | salt [16]
//!   chunk 0 .. chunk n-1, each = AES-256-GCM(chunk plaintext) || 16-byte tag
//!
//! - Object key  = HKDF-SHA256(ikm = library secret, salt = header salt, info = purpose).
//!   A fresh random salt per object means a fresh key per object, so the
//!   counter nonces below are never reused under the same key.
//! - Chunk nonce = 7 zero bytes | chunk index u32 BE | 1 if final chunk else 0
//!   (STREAM construction: chunks can't be reordered, and truncation is detected).
//! - AAD         = the 32-byte header, so header tampering fails authentication.
//!
//! Chunking lets the browser fetch and decrypt any byte range on its own,
//! which is what the planned service-worker streaming player needs.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

pub const MAGIC: &[u8; 4] = b"SSD1";
pub const HEADER_LEN: usize = 32;
pub const TAG_LEN: usize = 16;
pub const CHUNK_SIZE: u32 = 64 * 1024;

pub const INFO_OBJECT: &[u8] = b"savestate-demos/v1/object";
pub const INFO_MANIFEST: &[u8] = b"savestate-demos/v1/manifest";
pub const INFO_OBJECT_ID: &[u8] = b"savestate-demos/v1/object-id";

#[derive(Clone)]
pub struct Secret([u8; 32]);

impl Secret {
    pub fn generate() -> Result<Secret> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|e| anyhow::anyhow!("random: {e}"))?;
        Ok(Secret(bytes))
    }

    #[cfg(test)]
    pub fn from_bytes(bytes: [u8; 32]) -> Secret {
        Secret(bytes)
    }

    pub fn to_base64url(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.0)
    }

    pub fn from_base64url(text: &str) -> Result<Secret> {
        let bytes = URL_SAFE_NO_PAD
            .decode(text.trim())
            .context("secret is not valid base64url")?;
        let arr: [u8; 32] = bytes
            .try_into()
            .map_err(|_| anyhow::anyhow!("secret must be 32 bytes"))?;
        Ok(Secret(arr))
    }

    fn hkdf(&self, salt: Option<&[u8]>, info: &[u8]) -> [u8; 32] {
        let hk = Hkdf::<Sha256>::new(salt, &self.0);
        let mut out = [0u8; 32];
        hk.expand(info, &mut out).expect("32 bytes is a valid HKDF length");
        out
    }

    /// Opaque storage name for content of a given kind ("audio", "art"),
    /// keyed so the bucket reveals nothing without the secret.
    pub fn object_id(&self, kind: &str, plaintext_sha256: &str) -> String {
        let key = self.hkdf(None, INFO_OBJECT_ID);
        let mut mac = <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(&key).expect("any key length");
        mac.update(kind.as_bytes());
        mac.update(b":");
        mac.update(plaintext_sha256.as_bytes());
        hex::encode(&mac.finalize().into_bytes()[..16])
    }

    pub fn manifest_key(&self) -> String {
        format!("m/{}", self.object_id("manifest", ""))
    }
}

pub fn object_key(id: &str) -> String {
    format!("o/{id}")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn nonce(index: u32, last: bool) -> Nonce<aes_gcm::aead::consts::U12> {
    let mut n = [0u8; 12];
    n[7..11].copy_from_slice(&index.to_be_bytes());
    n[11] = last as u8;
    Nonce::from(n)
}

fn cipher(secret: &Secret, salt: &[u8], info: &[u8]) -> Aes256Gcm {
    let key = secret.hkdf(Some(salt), info);
    Aes256Gcm::new(&Key::<Aes256Gcm>::from(key))
}

pub fn encrypt(secret: &Secret, info: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).map_err(|e| anyhow::anyhow!("random: {e}"))?;
    encrypt_with_salt(secret, info, plaintext, salt, CHUNK_SIZE)
}

pub fn encrypt_with_salt(
    secret: &Secret,
    info: &[u8],
    plaintext: &[u8],
    salt: [u8; 16],
    chunk_size: u32,
) -> Result<Vec<u8>> {
    let mut header = Vec::with_capacity(HEADER_LEN);
    header.extend_from_slice(MAGIC);
    header.extend_from_slice(&chunk_size.to_be_bytes());
    header.extend_from_slice(&(plaintext.len() as u64).to_be_bytes());
    header.extend_from_slice(&salt);

    let aead = cipher(secret, &salt, info);
    let chunks: Vec<&[u8]> = if plaintext.is_empty() {
        vec![&[][..]]
    } else {
        plaintext.chunks(chunk_size as usize).collect()
    };
    if chunks.len() > u32::MAX as usize {
        bail!("object too large");
    }

    let mut out = header.clone();
    for (i, chunk) in chunks.iter().enumerate() {
        let last = i == chunks.len() - 1;
        let ct = aead
            .encrypt(&nonce(i as u32, last), Payload { msg: chunk, aad: &header })
            .map_err(|_| anyhow::anyhow!("encryption failed"))?;
        out.extend_from_slice(&ct);
    }
    Ok(out)
}

pub fn decrypt(secret: &Secret, info: &[u8], data: &[u8]) -> Result<Vec<u8>> {
    if data.len() < HEADER_LEN || &data[..4] != MAGIC {
        bail!("not an encrypted demos object");
    }
    let header = &data[..HEADER_LEN];
    let chunk_size = u32::from_be_bytes(header[4..8].try_into().unwrap()) as usize;
    let plain_len = u64::from_be_bytes(header[8..16].try_into().unwrap()) as usize;
    let salt = &header[16..32];
    if chunk_size == 0 {
        bail!("invalid chunk size");
    }
    let n_chunks = plain_len.div_ceil(chunk_size).max(1);
    let expected = HEADER_LEN + plain_len + n_chunks * TAG_LEN;
    if data.len() != expected {
        bail!("encrypted object has the wrong length");
    }

    let aead = cipher(secret, salt, info);
    let mut out = Vec::with_capacity(plain_len);
    let mut offset = HEADER_LEN;
    for i in 0..n_chunks {
        let last = i == n_chunks - 1;
        let this_plain = if last { plain_len - i * chunk_size } else { chunk_size };
        let ct = &data[offset..offset + this_plain + TAG_LEN];
        let pt = aead
            .decrypt(&nonce(i as u32, last), Payload { msg: ct, aad: header })
            .map_err(|_| anyhow::anyhow!("decryption failed (wrong secret or corrupted data)"))?;
        out.extend_from_slice(&pt);
        offset += this_plain + TAG_LEN;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secret(byte: u8) -> Secret {
        Secret::from_bytes([byte; 32])
    }

    #[test]
    fn roundtrip_various_sizes() {
        let s = secret(7);
        for len in [0usize, 1, 15, 16, 100, 1000, 1024, 3000] {
            let pt: Vec<u8> = (0..len).map(|i| (i * 31 % 251) as u8).collect();
            let ct = encrypt_with_salt(&s, INFO_OBJECT, &pt, [1; 16], 1024).unwrap();
            assert_eq!(decrypt(&s, INFO_OBJECT, &ct).unwrap(), pt, "len {len}");
        }
    }

    #[test]
    fn random_salts_differ() {
        let s = secret(1);
        let a = encrypt(&s, INFO_OBJECT, b"same").unwrap();
        let b = encrypt(&s, INFO_OBJECT, b"same").unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn wrong_secret_fails() {
        let ct = encrypt(&secret(1), INFO_OBJECT, b"hello").unwrap();
        assert!(decrypt(&secret(2), INFO_OBJECT, &ct).is_err());
    }

    #[test]
    fn wrong_purpose_fails() {
        let s = secret(1);
        let ct = encrypt(&s, INFO_OBJECT, b"hello").unwrap();
        assert!(decrypt(&s, INFO_MANIFEST, &ct).is_err());
    }

    #[test]
    fn tamper_detected() {
        let s = secret(3);
        let pt = vec![9u8; 5000];
        let ct = encrypt_with_salt(&s, INFO_OBJECT, &pt, [2; 16], 1024).unwrap();
        // flip a ciphertext byte
        let mut bad = ct.clone();
        bad[HEADER_LEN + 10] ^= 1;
        assert!(decrypt(&s, INFO_OBJECT, &bad).is_err());
        // flip a header byte (salt)
        let mut bad = ct.clone();
        bad[20] ^= 1;
        assert!(decrypt(&s, INFO_OBJECT, &bad).is_err());
        // truncate the final chunk and lie about the length
        let mut bad = ct[..HEADER_LEN + 2 * (1024 + TAG_LEN)].to_vec();
        bad[8..16].copy_from_slice(&(2048u64).to_be_bytes());
        assert!(decrypt(&s, INFO_OBJECT, &bad).is_err());
        // swap two chunks
        let mut bad = ct.clone();
        let c = 1024 + TAG_LEN;
        let (a, b) = (HEADER_LEN, HEADER_LEN + c);
        let first: Vec<u8> = bad[a..a + c].to_vec();
        let second: Vec<u8> = bad[b..b + c].to_vec();
        bad[a..a + c].copy_from_slice(&second);
        bad[b..b + c].copy_from_slice(&first);
        assert!(decrypt(&s, INFO_OBJECT, &bad).is_err());
    }

    #[test]
    fn secret_base64_roundtrip() {
        let s = Secret::generate().unwrap();
        let text = s.to_base64url();
        assert_eq!(text.len(), 43);
        assert_eq!(Secret::from_base64url(&text).unwrap().0, s.0);
    }

    #[test]
    fn object_ids_are_stable_and_distinct() {
        let s = secret(5);
        assert_eq!(s.object_id("audio", "abc"), s.object_id("audio", "abc"));
        assert_ne!(s.object_id("audio", "abc"), s.object_id("art", "abc"));
        assert_ne!(s.object_id("audio", "abc"), secret(6).object_id("audio", "abc"));
        assert_eq!(s.object_id("audio", "abc").len(), 32);
    }

    /// Writes the cross-language test vector used by web/src/lib/crypto.test.ts.
    /// Run with: cargo test write_web_test_vector -- --ignored
    #[test]
    #[ignore]
    fn write_web_test_vector() {
        let s = Secret::from_bytes(core::array::from_fn(|i| i as u8));
        let pt: Vec<u8> = (0..2500u32).map(|i| (i % 256) as u8).collect();
        let ct = encrypt_with_salt(&s, INFO_OBJECT, &pt, [0xAB; 16], 1024).unwrap();
        let manifest_ct =
            encrypt_with_salt(&s, INFO_MANIFEST, br#"{"hello":"world"}"#, [0xCD; 16], CHUNK_SIZE)
                .unwrap();
        let json = serde_json::json!({
            "secret": s.to_base64url(),
            "plaintext_sha256": sha256_hex(&pt),
            "plaintext_len": pt.len(),
            "object_hex": hex::encode(&ct),
            "manifest_hex": hex::encode(&manifest_ct),
            "manifest_plaintext": "{\"hello\":\"world\"}",
            "manifest_key": s.manifest_key(),
            "audio_id_for_abc": s.object_id("audio", "abc"),
        });
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/src/lib/crypto.test-vector.json");
        std::fs::write(path, serde_json::to_string_pretty(&json).unwrap()).unwrap();
    }
}
