// Linux pilot. One profile per agent/channel, protected by the OS account.
// A random key alongside the snapshot protects a copied snapshot, not a stolen directory.
use anyhow::{ensure, Context, Result};
use chacha20poly1305::{
    aead::{Aead, AeadCore, OsRng, Payload},
    KeyInit, XChaCha20Poly1305, XNonce,
};
use openmls::prelude::OpenMlsProvider;
use openmls_rust_crypto::OpenMlsRustCrypto;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

#[derive(Serialize, Deserialize, Default)]
pub struct State {
    pub identity: Vec<u8>,
    pub room: Vec<u8>,
    pub moderator: Vec<u8>,
    pub admitted: Vec<String>,
    pub joined: bool,
    pub removed: bool,
    pub(crate) storage: Vec<(Vec<u8>, Vec<u8>)>,
}

pub struct Profile {
    root: PathBuf,
    lock: File,
    cipher: XChaCha20Poly1305,
}
fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    Ok(())
}
impl Profile {
    pub fn open(path: &Path, init: bool) -> Result<Self> {
        if init {
            DirBuilder::new()
                .mode(0o700)
                .create(path)
                .context("init needs a new profile directory")?;
        }
        let info = fs::symlink_metadata(path)?;
        ensure!(
            info.is_dir() && info.permissions().mode() & 0o077 == 0,
            "expected a private directory (0700)"
        );
        let lock = File::open(path)?;
        lock.try_lock().context("profile busy")?;
        let key = path.join("local.key");
        if init {
            write(&key, &XChaCha20Poly1305::generate_key(&mut OsRng))?;
        }
        let material = Zeroizing::new(fs::read(key)?);
        let cipher = XChaCha20Poly1305::new_from_slice(&material)
            .ok()
            .context("invalid key")?;
        Ok(Self {
            root: path.to_owned(),
            lock,
            cipher,
        })
    }
    pub fn load(&self, p: &OpenMlsRustCrypto) -> Result<State> {
        let data = fs::read(self.root.join("state.bin"))?;
        self.restore(p, &data, b"")
    }
    pub fn decrypt<T: serde::de::DeserializeOwned>(&self, data: &[u8], aad: &[u8]) -> Result<T> {
        ensure!(data.len() > 24, "missing encrypted record");
        let plain = Zeroizing::new(
            self.cipher
                .decrypt(
                    XNonce::from_slice(&data[..24]),
                    Payload {
                        msg: &data[24..],
                        aad,
                    },
                )
                .ok()
                .context("invalid encrypted record")?,
        );
        Ok(serde_json::from_slice(&plain)?)
    }
    pub fn restore(&self, p: &OpenMlsRustCrypto, data: &[u8], aad: &[u8]) -> Result<State> {
        let mut state: State = self.decrypt(data, aad)?;
        *p.storage().values.write().unwrap() = state.storage.drain(..).collect();
        Ok(state)
    }
    pub fn save(&self, p: &OpenMlsRustCrypto, state: &mut State) -> Result<()> {
        let data = self.snapshot(p, state, b"")?;
        let temp = self.root.join("pending.bin");
        write(&temp, &data).context("cannot create snapshot, inspect interrupted write")?;
        fs::rename(temp, self.root.join("state.bin"))?;
        self.lock.sync_all()?;
        Ok(())
    }
    pub fn snapshot(
        &self,
        p: &OpenMlsRustCrypto,
        state: &mut State,
        aad: &[u8],
    ) -> Result<Vec<u8>> {
        state.storage = p
            .storage()
            .values
            .read()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        self.encrypt(state, aad)
    }
    pub fn encrypt<T: Serialize>(&self, state: &T, aad: &[u8]) -> Result<Vec<u8>> {
        let bytes = Zeroizing::new(serde_json::to_vec(state)?);
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let mut data = nonce.to_vec();
        data.extend(
            self.cipher
                .encrypt(
                    &nonce,
                    Payload {
                        msg: bytes.as_slice(),
                        aad,
                    },
                )
                .ok()
                .context("encryption failed")?,
        );
        Ok(data)
    }
}
