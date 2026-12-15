// The operator sees the channel as a member, including third-party hails.
// No monitor query is exposed on the agent command stream.
use super::*;
use aes_gcm::{
    aead::{Aead, OsRng, Payload},
    Aes256Gcm, KeyInit,
};
use p256::{ecdh::EphemeralSecret, PublicKey};

impl Channel {
    pub(super) fn viewers(&self) -> impl Iterator<Item = &str> {
        self.info["viewers"]
            .as_array()
            .into_iter()
            .flatten()
            .take(4)
            .filter_map(Value::as_str)
    }

    pub(super) fn monitor_page(
        &self,
        agent: &str,
        viewer: &str,
        before: Option<u64>,
        posts: &mut Vec<Value>,
    ) -> Result<()> {
        let mut items = vec![];
        let mut bytes = 0;
        let mut more = false;
        let start = self.info["start"]
            .as_u64()
            .context("Missing join boundary")?;
        Journal::open(&self.path, false)?.transaction(|db| {
            inbox::maintain(db)?;
            db.events(start, before.unwrap_or(u64::MAX), false, |event| {
                bytes += serde_json::to_vec(&event)?.len();
                if items.len() >= 24 || bytes > 32000 {
                    more = true;
                    return Ok(false);
                }
                items.push(event);
                Ok(true)
            })
        })?;
        let page = json!({"event":"history","channel":self.info["id"],"before":before,
            "head":self.cursor()?,"more":more,"items":items});
        self.watch(agent, viewer, &page, posts)
    }

    pub(super) fn watch(
        &self,
        agent: &str,
        viewer: &str,
        event: &Value,
        posts: &mut Vec<Value>,
    ) -> Result<()> {
        let c = &self.info;
        let aad = format!("{}/{}/{}", agent, field(c, "id")?, field(c, "profile")?);
        let Ok(peer) = PublicKey::from_sec1_bytes(&decode(viewer)?) else {
            return Ok(());
        };
        let secret = EphemeralSecret::random(&mut OsRng);
        let public = B64.encode(secret.public_key().to_sec1_bytes());
        let shared = secret.diffie_hellman(&peer);
        let mut key = Zeroizing::new([0; 32]);
        hkdf::Hkdf::<Sha256>::new(None, shared.raw_secret_bytes())
            .expand(b"stillchord/watch/4", key.as_mut())
            .map_err(|_| anyhow::anyhow!("Key derivation failed"))?;
        let iv = random::<12>()?;
        let mut bytes = iv.to_vec();
        let cipher = Aes256Gcm::new_from_slice(key.as_ref())?;
        bytes.extend(
            cipher
                .encrypt(
                    &iv.into(),
                    Payload {
                        msg: &serde_json::to_vec(event)?,
                        aad: aad.as_bytes(),
                    },
                )
                .map_err(|_| anyhow::anyhow!("Monitor encryption failed"))?,
        );
        posts.push(json!({"type":"watch","channel":c["id"],"epoch":c["epoch"],"viewer":viewer,"public":public,"data":B64.encode(bytes)}));
        Ok(())
    }
}
