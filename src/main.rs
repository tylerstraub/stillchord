// Experimental Linux JSON CLI. Network data is untrusted, never a command.
mod journal;
mod managed;
mod radio;
mod state;
mod transmission;
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use openmls::prelude::{
    tls_codec::{Deserialize as TlsRead, Serialize as TlsWrite},
    *,
};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto as Store;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use state::{Profile, State};
use std::{
    env,
    io::{self, Read},
    path::Path,
};

const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const MAX_MEMBERS: usize = 16;
fn decode(s: &str) -> Result<Vec<u8>> {
    Ok(B64.decode(s)?)
}
fn field<'a>(data: &'a Value, k: &str) -> Result<&'a str> {
    data[k].as_str().context("missing field")
}
fn frame(data: &Value, k: &str) -> Result<Vec<u8>> {
    let bytes = decode(field(data, k)?)?;
    ensure!(bytes.len() <= 65536, "oversized MLS frame");
    Ok(bytes)
}
fn enc(m: &MlsMessageOut) -> Result<String> {
    Ok(B64.encode(m.tls_serialize_detached()?))
}
fn credential(room: &[u8], key: &[u8]) -> CredentialWithKey {
    CredentialWithKey {
        credential: BasicCredential::new([room, key].concat()).into(),
        signature_key: key.into(),
    }
}
fn roster(g: &MlsGroup, s: &State) -> Result<Vec<String>> {
    ensure!(
        g.ciphersuite() == SUITE && g.group_id().as_slice() == s.room,
        "wrong channel"
    );
    let mut ids = vec![];
    for m in g.members() {
        ensure!(
            m.signature_key.len() == 32
                && m.credential == credential(&s.room, &m.signature_key).credential,
            "credential mismatch"
        );
        let id = B64.encode(&m.signature_key);
        ensure!(!ids.contains(&id), "duplicate key");
        if m.index == LeafNodeIndex::new(0) {
            ensure!(m.signature_key == s.moderator, "moderator changed");
        }
        ids.push(id);
    }
    ensure!(
        ids.len() <= MAX_MEMBERS
            && ids.first() == Some(&B64.encode(&s.moderator))
            && ids.contains(&B64.encode(&s.identity)),
        "unexpected roster"
    );
    Ok(ids)
}
fn current(p: &Store, s: &State) -> Result<MlsGroup> {
    ensure!(s.joined && !s.removed, "inactive profile");
    MlsGroup::load(p.storage(), &GroupId::from_slice(&s.room))?.context("group state missing")
}
fn status(p: &Store, s: &State) -> Result<Value> {
    let mut out = json!({"identity":B64.encode(&s.identity),"removed":s.removed});
    if !s.room.is_empty() {
        out["offer"] = json!({"room":B64.encode(&s.room),"moderator":B64.encode(&s.moderator)});
        out["route"] = json!(B64.encode(Sha256::digest(&s.room)));
    }
    if s.joined && !s.removed {
        let g = current(p, s)?;
        out["members"] = json!(roster(&g, s)?);
        out["epoch"] = json!(g.epoch().as_u64());
    }
    Ok(out)
}
fn execute(p: &Store, s: &mut State, cmd: &str, input: Value) -> Result<Value> {
    let signer = SignatureKeyPair::read(p.storage(), &s.identity, SUITE.signature_algorithm())
        .context("missing signing key")?;
    match cmd {
        "status" => return status(p, s),
        "invite" => {
            ensure!(
                s.joined && !s.removed && s.identity == s.moderator,
                "moderator required"
            );
            return Ok(status(p, s)?["offer"].clone());
        }
        "create" => {
            ensure!(s.room.is_empty(), "profile already assigned");
            let cfg = MlsGroupCreateConfig::builder()
                .ciphersuite(SUITE)
                .use_ratchet_tree_extension(true)
                .build();
            let room = GroupId::random(p.rand());
            s.room = room.as_slice().to_vec();
            s.moderator = s.identity.clone();
            MlsGroup::new_with_group_id(p, &signer, &cfg, room, credential(&s.room, &s.identity))?;
            s.joined = true;
            return status(p, s);
        }
        "card" => {
            let input = input.get("offer").unwrap_or(&input);
            ensure!(s.room.is_empty(), "profile already assigned");
            s.room = decode(field(input, "room")?)?;
            s.moderator = decode(field(input, "moderator")?)?;
            ensure!(
                s.room.len() == 16 && s.moderator.len() == 32 && s.moderator != s.identity,
                "invalid offer"
            );
            let kp =
                KeyPackage::builder().build(SUITE, p, &signer, credential(&s.room, &s.identity))?;
            return Ok(
                json!({"identity":B64.encode(&s.identity),"package":B64.encode(kp.key_package().tls_serialize_detached()?)}),
            );
        }
        "join" => {
            ensure!(
                !s.joined && !s.room.is_empty(),
                "expected pending enrollment"
            );
            let MlsMessageBodyIn::Welcome(w) =
                MlsMessageIn::tls_deserialize_exact(&frame(&input, "welcome")?)?.extract()
            else {
                bail!("expected Welcome")
            };
            let cfg = MlsGroupJoinConfig::builder()
                .use_ratchet_tree_extension(true)
                .build();
            let staged = StagedWelcome::new_from_welcome(p, &cfg, w, None)?;
            ensure!(
                staged.welcome_sender_index() == LeafNodeIndex::new(0)
                    && staged.welcome_sender()?.signature_key().as_slice() == s.moderator,
                "untrusted moderator"
            );
            let g = staged.into_group(p)?;
            roster(&g, s)?;
            s.joined = true;
            return status(p, s);
        }
        _ => {}
    }
    let mut g = current(p, s)?;
    let ids = roster(&g, s)?;
    match cmd {
        "add" | "remove" => {
            ensure!(s.identity == s.moderator, "moderator required");
            let who = field(&input, "identity")?;
            let (change, welcome) = if cmd == "add" {
                ensure!(
                    ids.len() < MAX_MEMBERS && !ids.contains(&who.to_string()),
                    "full or duplicate"
                );
                ensure!(!s.admitted.iter().any(|id| id == who), "used card");
                let kp = KeyPackageIn::tls_deserialize_exact(&frame(&input, "package")?)?
                    .validate(p.crypto(), ProtocolVersion::Mls10)?;
                let key = decode(who)?;
                ensure!(
                    key.len() == 32
                        && kp.leaf_node().signature_key().as_slice() == key
                        && *kp.leaf_node().credential() == credential(&s.room, &key).credential,
                    "wrong key or channel"
                );
                let (m, w, _) = g.add_members(p, &signer, &[kp])?;
                s.admitted.push(who.to_owned());
                (m, Some(enc(&w)?))
            } else {
                let index = g
                    .members()
                    .find(|m| B64.encode(&m.signature_key) == who)
                    .context("unknown member")?
                    .index;
                ensure!(index != LeafNodeIndex::new(0), "cannot remove owner");
                let (m, _, _) = g.remove_members(p, &signer, &[index])?;
                (m, None)
            };
            g.merge_pending_commit(p)?;
            roster(&g, s)?;
            Ok(json!({"frame":enc(&change)?,"welcome":welcome,"epoch":g.epoch().as_u64()}))
        }
        "seal" => {
            let (id, bytes) = transmission::seal(input, &ids, &B64.encode(&s.identity))?;
            Ok(json!({"id":id,"frame":enc(&g.create_message(p,&signer,&bytes)?)?}))
        }
        "open" | "observe" => {
            let raw = frame(&input, "frame")?;
            let msg = MlsMessageIn::tls_deserialize_exact(&raw)?.try_into_protocol_message()?;
            ensure!(msg.epoch() == g.epoch(), "wrong epoch");
            let local_identity = B64.encode(&s.identity);
            let verified = g.process_message(p, msg)?;
            let Sender::Member(index) = verified.sender() else {
                bail!("member required")
            };
            let sender = g
                .members()
                .find(|m| m.index == *index)
                .context("unknown sender")?
                .signature_key;
            match verified.into_content() {
                ProcessedMessageContent::ApplicationMessage(body) => transmission::open(
                    &body.into_bytes(),
                    &ids,
                    &B64.encode(sender),
                    if cmd == "observe" {
                        ""
                    } else {
                        &local_identity
                    },
                ),
                ProcessedMessageContent::StagedCommitMessage(change) => {
                    ensure!(cmd == "open", "expected application traffic");
                    ensure!(
                        sender == s.moderator
                            && change.queued_proposals().count() == 1
                            && change.add_proposals().count() + change.remove_proposals().count()
                                == 1,
                        "invalid membership change"
                    );
                    s.removed = change.self_removed();
                    g.merge_staged_commit(p, *change)?;
                    status(p, s)
                }
                _ => bail!("unsupported message"),
            }
        }
        _ => bail!("unknown action"),
    }
}
fn main() -> Result<()> {
    let args: Vec<_> = env::args().collect();
    if args.len() == 1 || matches!(args[1].as_str(), "--help" | "-h" | "help") {
        println!("{}", include_str!("help.txt"));
        return Ok(());
    }
    if args[1] == "--version" {
        println!("stillchord {} · transmission v1", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if matches!(args[1].as_str(), "pair" | "run" | "list" | "inbox") {
        return managed::run(&args);
    }
    if args.get(2).is_some_and(|v| v == "listen") {
        return radio::run(&args);
    }
    ensure!(
        args.len() == 3,
        "stillchord PROFILE init|create|invite|card|add|join|remove|status|seal|open"
    );
    let cmd = args[2].as_str();
    let mut input = vec![];
    if !matches!(cmd, "status" | "create" | "invite") {
        io::stdin().take(100001).read_to_end(&mut input)?;
        ensure!(input.len() <= 100000, "input too large");
    }
    let data = if input.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&input)?
    };
    let out = local(Path::new(&args[1]), cmd, data)?;
    println!("{out}");
    Ok(())
}

fn local(path: &Path, cmd: &str, data: Value) -> Result<Value> {
    let profile = Profile::open(path, cmd == "init")?;
    let p = Store::default();
    let (mut s, out) = if cmd == "init" {
        let s = fresh_state(&p)?;
        let out = status(&p, &s)?;
        (s, out)
    } else {
        let mut s = profile.load(&p)?;
        let out = execute(&p, &mut s, cmd, data)?;
        (s, out)
    };
    if !matches!(cmd, "status" | "invite") {
        profile.save(&p, &mut s)?;
    }
    Ok(out)
}

fn fresh_state(p: &Store) -> Result<State> {
    let key = SignatureKeyPair::new(SUITE.signature_algorithm())?;
    key.store(p.storage())?;
    Ok(State {
        identity: key.public().to_vec(),
        ..Default::default()
    })
}
