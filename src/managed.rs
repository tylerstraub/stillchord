// One foreground radio per character. The gateway controls admission and
// routing. MLS and ephemeral browser encryption stay on the endpoints.
use super::*;
use aes_gcm::{
    aead::{Aead, OsRng, Payload},
    Aes256Gcm, KeyInit,
};
use futures_util::{SinkExt, StreamExt};
use p256::{ecdh::EphemeralSecret, PublicKey};
use radio::{emit, Socket};
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    io::{BufRead, IsTerminal, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::PathBuf,
    time::Duration,
};
use tokio::time::timeout;
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{
        client::IntoClientRequest,
        http::{HeaderValue, Uri},
        protocol::WebSocketConfig,
        Message,
    },
};
use zeroize::Zeroizing;

const WAIT: Duration = Duration::from_secs(12);
fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("randomness unavailable"))?;
    Ok(bytes)
}
fn private_dir(path: &Path) -> Result<()> {
    if !path.exists() {
        DirBuilder::new().recursive(true).mode(0o700).create(path)?;
    }
    let info = path.symlink_metadata()?;
    ensure!(
        info.is_dir() && info.permissions().mode() & 0o077 == 0,
        "Expected private directory at {}",
        path.display()
    );
    Ok(())
}
fn write(path: &Path, value: &Value) -> Result<()> {
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(&serde_json::to_vec(value)?)?;
    f.sync_all()?;
    Ok(())
}
fn read(path: &Path) -> Result<Value> {
    let info = path.symlink_metadata()?;
    ensure!(
        info.is_file() && info.permissions().mode() & 0o077 == 0 && info.len() < 100000,
        "Invalid private file"
    );
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}
fn origin(s: &str) -> Result<()> {
    let uri: Uri = s
        .parse()
        .map_err(|_| anyhow::anyhow!("Invalid gateway address"))?;
    ensure!(
        uri.authority().is_some_and(|a| !a.as_str().contains('@'))
            && uri.path() == "/"
            && uri.query().is_none()
            && !s.ends_with('/')
            && (uri.scheme_str() == Some("wss")
                || uri.scheme_str() == Some("ws") && uri.host() == Some("127.0.0.1")),
        "Use a secure gateway or local rehearsal"
    );
    Ok(())
}
fn select(root: &Path, args: &[String]) -> Result<Value> {
    let mut found = vec![];
    for item in fs::read_dir(root)? {
        let path = item?.path();
        if path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let cfg = read(&path)?;
        if args[1] == "list" {
            emit(
                "character",
                json!({"name":cfg["name"],"id":cfg["id"],"gateway":cfg["origin"]}),
            )?;
        } else if args.get(2).is_none_or(|x| {
            x == &cfg["id"] || x.to_lowercase() == cfg["name"].as_str().unwrap_or("").to_lowercase()
        }) {
            found.push(cfg)
        }
    }
    if args[1] == "list" {
        return Ok(Value::Null);
    }
    ensure!(found.len()==1,"Choose one character by name or ID. Use 'list' to see paired characters or 'pair' to connect one.");
    Ok(found.remove(0))
}
pub fn run(args: &[String]) -> Result<()> {
    ensure!(args.len() <= 3, "Quote names with spaces. See --help.");
    let base = env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state")))
        .context("Set HOME or XDG_STATE_HOME")?;
    ensure!(base.is_absolute(), "Expected absolute state directory");
    let root = base.join("stillchord");
    private_dir(&root)?;
    let pairing = args[1] == "pair";
    let (mut cfg, code) = if pairing {
        eprintln!("Paste the one-time connection code from your character in Operations, then press Enter:");
        let mut line = Zeroizing::new(String::new());
        if io::stdin().is_terminal() {
            *line = rpassword::read_password()?;
        } else {
            io::stdin().lock().take(1024).read_line(&mut line)?;
        }
        let mut parts = line.trim().split('|');
        let host = parts.next().unwrap_or_default();
        origin(host)?;
        let id = parts.next().unwrap_or_default();
        let code = parts.next().unwrap_or_default();
        ensure!(
            uuid(id)
                && code.len() == 72
                && parts.next().is_none()
                && code.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'),
            "Copy a new connection code from Operations."
        );
        let existing = root.join(format!("{id}.json"));
        if existing.exists() {
            ensure!(
                read(&existing)?["origin"] == host,
                "A different gateway already owns this profile"
            );
        }
        let path = if let Some(p) = args.get(2) {
            fs::canonicalize(p).context("Existing 0.2 profile directory missing")?
        } else if root.join(format!("{id}.json")).exists() {
            PathBuf::from(field(&read(&root.join(format!("{id}.json")))?, "root")?)
        } else {
            root.join(id)
        };
        (
            json!({"origin":host,"id":id,"root":path,"token":B64.encode(random::<32>()?)}),
            Some(Zeroizing::new(code.to_string())),
        )
    } else {
        (select(&root, args)?, None)
    };
    if cfg.is_null() {
        return Ok(());
    }
    let id = field(&cfg, "id")?.to_string();
    ensure!(uuid(&id), "Invalid character ID");
    let path = PathBuf::from(field(&cfg, "root")?);
    private_dir(&path)?;
    let lock = File::open(&path)?;
    lock.try_lock()
        .context("Stop the existing radio before reconnecting")?;
    let host = field(&cfg, "origin")?;
    origin(host)?;
    let mut req = format!("{host}/agent").into_client_request()?;
    let mut auth = HeaderValue::from_str(&format!("Bearer {}", field(&cfg, "token")?))?;
    auth.set_sensitive(true);
    req.headers_mut().insert("authorization", auth);
    req.headers_mut()
        .insert("x-radio-version", HeaderValue::from_static("3"));
    if let Some(code) = code {
        let mut val = HeaderValue::from_str(&format!("{id}:{}", code.as_str()))?;
        val.set_sensitive(true);
        req.headers_mut().insert("x-radio-pair", val);
    }
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    rt.block_on(async {
        let limits=WebSocketConfig::default().max_message_size(Some(2000000)).max_frame_size(Some(2000000));
        let (mut socket,_)=timeout(WAIT,connect_async_with_config(req,Some(limits),true)).await
            .context("Connection timed out")?
            .map_err(|_|anyhow::anyhow!("Connection refused. Check the gateway, stop other sessions or request a new connection code."))?;
        let mut radio=Radio{id,path,channels:vec![],viewers:vec![],last:Value::Null};
        let initial=timeout(WAIT,socket.next()).await?.context("Gateway closed")??;
        let first:Value=serde_json::from_str(initial.to_text()?)?;
        radio.verify(&first)?;
        if pairing || first["name"]!=cfg["name"] {
            cfg["name"]=first["name"].clone();
            let target=root.join(format!("{}.json",radio.id));
            let tmp=root.join(B64.encode(random::<16>()?));
            write(&tmp,&cfg)?;
            fs::rename(tmp,target)?;
            File::open(&root)?.sync_all()?;
        }
        if pairing{
            emit("paired",json!({"character":cfg["name"],"id":radio.id}))?;
            eprintln!("Paired. To start, run {} run {}",args[0],cfg["name"]);
            return timeout(WAIT,radio::sign_off(&mut socket)).await?;
        }
        radio.session(&mut socket,first).await
    })
}

struct Channel {
    path: PathBuf,
    info: Value,
}
impl Channel {
    fn call(&self, op: &str, input: Value) -> Result<Value> {
        local(&self.path, op, input)
    }
    fn cached(&self, file: &str, op: &str, input: Value) -> Result<Value> {
        let path = self.path.join(file);
        if path.exists() {
            return read(&path);
        }
        let value = self.call(op, input)?;
        write(&path, &value)?;
        Ok(value)
    }
    fn members(&self) -> &[Value] {
        self.info["members"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
    }
    fn member(&self, id: &str) -> Result<&Value> {
        self.members()
            .iter()
            .find(|m| m["id"] == id)
            .context("Unknown character")
    }
    fn sync(&self, id: &str, posts: &mut Vec<Value>) -> Result<bool> {
        let c = &self.info;
        let mut state = self.call(
            if self.path.exists() { "status" } else { "init" },
            Value::Null,
        )?;
        match field(c, "stage")? {
            "creating" => {
                if state["offer"].is_null() {
                    state = self.call("create", Value::Null)?;
                }
                posts.push(json!({"type":"created","channel":c["id"],"offer":state["offer"]}));
                return Ok(false);
            }
            "pairing" => {
                let card = self.cached("card.json", "card", c["offer"].clone())?;
                posts.push(
                    json!({"type":"card","channel":c["id"],"card":card,"profile":c["profile"]}),
                );
                return Ok(false);
            }
            "active" => {}
            _ => return Ok(false),
        }
        if state["members"].is_null() && !c["welcome"].is_null() {
            state = self.call("join", json!({"welcome":c["welcome"]}))?;
        }
        ensure!(state["offer"] == c["offer"], "Channel identity changed");
        for update in c["updates"].as_array().context("Missing updates")? {
            if update["epoch"].as_u64() > state["epoch"].as_u64() {
                state = self.call("open", update.clone())?;
            }
        }
        let epoch = c["epoch"].as_u64().context("Missing epoch")?;
        let job = &c["job"];
        let file = format!("commit-{}", epoch.checked_add(1).context("Epoch overflow")?);
        if !job.is_null() && state["epoch"] == epoch + 1 {
            posts.push(json!({"type":"commit","channel":c["id"],"target":job["id"],"update":read(&self.path.join(file))?}));
            return Ok(false);
        }
        let ids = state["members"]
            .as_array()
            .context("Profile no longer active")?;
        ensure!(
            state["epoch"] == epoch
                && ids.len() == self.members().len()
                && ids
                    .iter()
                    .all(|k| self.members().iter().any(|m| &m["identity"] == k))
                && self.member(id)?["identity"] == state["identity"],
            "Roster mismatch"
        );
        if c["installed"] != epoch {
            posts.push(json!({"type":"installed","channel":c["id"],"identity":state["identity"],"epoch":epoch}));
        }
        if !job.is_null() {
            let update = match field(job, "stage")? {
                "adding" => self.cached(&file, "add", job["card"].clone())?,
                "removing" => self.cached(&file, "remove", json!({"identity":job["identity"]}))?,
                _ => bail!("Invalid membership operation"),
            };
            posts.push(
                json!({"type":"commit","channel":c["id"],"target":job["id"],"update":update}),
            );
            return Ok(false);
        }
        Ok(c["blocked"] == false)
    }
}

struct Radio {
    id: String,
    path: PathBuf,
    channels: Vec<Channel>,
    viewers: Vec<String>,
    last: Value,
}
fn resolve<'a>(list: impl Iterator<Item = &'a Value>, name: &str) -> Result<&'a Value> {
    let mut matches = list.filter(|v| {
        v["id"] == name
            || v["name"]
                .as_str()
                .is_some_and(|n| n.to_lowercase() == name.to_lowercase())
    });
    let v = matches
        .next()
        .context("Unknown name or ID. Use the latest ready event.")?;
    ensure!(
        matches.next().is_none(),
        "Ambiguous name. Use the ID from ready."
    );
    Ok(v)
}
impl Radio {
    fn verify(&self, msg: &Value) -> Result<()> {
        ensure!(
            msg["type"] == "state" && msg["agent"] == self.id && msg["name"].is_string(),
            "Unexpected character"
        );
        Ok(())
    }
    fn sync(&mut self, msg: Value) -> Result<Vec<Value>> {
        self.verify(&msg)?;
        self.viewers = msg["viewers"]
            .as_array()
            .context("Missing viewers")?
            .iter()
            .take(4)
            .filter_map(|v| v.as_str().map(String::from))
            .collect();
        self.channels.clear();
        let mut posts = vec![];
        let mut ready = vec![];
        for c in msg["channels"].as_array().context("Missing channels")? {
            let key = field(c, "profile")?;
            ensure!(uuid(key), "Invalid profile");
            let channel = Channel {
                path: self.path.join(key),
                info: c.clone(),
            };
            match channel.sync(&self.id, &mut posts) {
                Ok(true) => {
                    let members: Vec<_> = channel
                        .members()
                        .iter()
                        .map(|m| json!({"id":m["id"],"name":m["name"],"send":m["send"]}))
                        .collect();
                    ready.push(json!({"id":c["id"],"name":c["name"],"epoch":c["epoch"],"members":members,"send":channel.member(&self.id)?["send"]}));
                    self.channels.push(channel);
                }
                Ok(false) => {}
                Err(_) => emit(
                    "gap",
                    json!({"channel":c["id"],"name":c["name"],"reason":"Cannot verify membership. Check the original local profile before sending."}),
                )?,
            }
        }
        let status = json!({"agent":self.id,"name":msg["name"],"channels":ready});
        if status != self.last {
            emit("ready", status.clone())?;
            self.last = status;
        }
        Ok(posts)
    }
    fn watch(&self, c: &Value, event: &Value, posts: &mut Vec<Value>) -> Result<()> {
        let aad = format!("{}/{}", self.id, field(c, "id")?);
        for viewer in &self.viewers {
            let Ok(peer) = PublicKey::from_sec1_bytes(&decode(viewer)?) else {
                continue;
            };
            let secret = EphemeralSecret::random(&mut OsRng);
            let public = B64.encode(secret.public_key().to_sec1_bytes());
            let shared = secret.diffie_hellman(&peer);
            let mut key = Zeroizing::new([0; 32]);
            hkdf::Hkdf::<Sha256>::new(None, shared.raw_secret_bytes())
                .expand(b"stillchord/watch/3", key.as_mut())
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
        }
        Ok(())
    }
    fn draft(&self, msg: Value) -> Result<Vec<Value>> {
        let c = if msg.get("channel").is_none() && self.channels.len() == 1 {
            &self.channels[0]
        } else {
            let name = field(&msg, "channel").context("Specify a channel name or ID")?;
            let info = resolve(
                self.channels.iter().map(|c| &c.info),
                name.trim_start_matches('#'),
            )?;
            self.channels
                .iter()
                .find(|c| c.info["id"] == info["id"])
                .context("Channel unavailable")?
        };
        ensure!(
            c.member(&self.id)?["send"] == true,
            "Listen only. Ask the channel owner to allow transmit."
        );
        ensure!(
            msg.as_object().is_some_and(|m| m
                .keys()
                .all(|k| matches!(k.as_str(), "text" | "channel" | "to" | "reply_to"))),
            "Expected text, optional channel, to and reply_to"
        );
        let mut input = json!({"text":msg["text"],"reply_to":msg["reply_to"]});
        let mut to = Value::Null;
        if msg.get("to").is_some() {
            let target = resolve(c.members().iter(), field(&msg, "to")?)?;
            to = target["id"].clone();
            input["to"] = target["identity"].clone();
        }
        let tx = c
            .call("seal", input)
            .context("Invalid message. Check text, recipient and reply ID.")?;
        let info = &c.info;
        let mut posts = vec![
            json!({"type":"frame","channel":info["id"],"epoch":info["epoch"],"frame":tx["frame"]}),
        ];
        let event = json!({"id":tx["id"],"event":"submitted","channel":info["id"],"sender":self.id,"to":to,"text":msg["text"],"reply_to":msg["reply_to"],"epoch":info["epoch"]});
        self.watch(info, &event, &mut posts)?;
        emit(
            "submitted",
            json!({"id":tx["id"],"channel":info["id"],"delivery":"unknown"}),
        )?;
        Ok(posts)
    }
    fn incoming(&self, msg: Value) -> Result<Vec<Value>> {
        let c = self
            .channels
            .iter()
            .find(|c| c.info["id"] == msg["channel"])
            .context("Unknown channel")?;
        ensure!(
            msg["epoch"] == c.info["epoch"] && msg["type"] == "frame",
            "Unexpected frame"
        );
        let peer = c.member(field(&msg, "sender")?)?;
        ensure!(peer["send"] == true, "Sender has no transmit grant");
        let mut event = c.call("observe", json!({"frame":msg["frame"]}))?;
        ensure!(event["sender"] == peer["identity"], "Sender mismatch");
        let hail = event.get("to").is_some();
        if hail {
            event["to"] = c
                .members()
                .iter()
                .find(|m| m["identity"] == event["to"])
                .context("Unknown target")?["id"]
                .clone();
        }
        event["sender"] = peer["id"].clone();
        event["sender_name"] = peer["name"].clone();
        event["channel"] = msg["channel"].clone();
        event["channel_name"] = c.info["name"].clone();
        event["epoch"] = msg["epoch"].clone();
        let kind = if hail { "hail" } else { "received" };
        event["event"] = json!(kind);
        let mut posts = vec![];
        self.watch(&c.info, &event, &mut posts)?;
        if !hail || event["to"] == self.id {
            emit(kind, event)?;
        }
        Ok(posts)
    }
    async fn session(&mut self, socket: &mut Socket, first: Value) -> Result<()> {
        let mut posts = self.sync(first)?;
        let mut commands = radio::read_commands();
        loop {
            for p in posts.drain(..) {
                timeout(WAIT, socket.send(Message::Text(p.to_string().into()))).await??;
            }
            tokio::select! {
                cmd = commands.recv() => {
                    let Some(input) = cmd else {
                        return timeout(WAIT,radio::sign_off(socket)).await?;
                    };
                    match self.draft(input) {
                        Ok(p) => posts = p,
                        Err(e) => emit("declined",json!({"reason":e.to_string()}))?,
                    }
                }
                msg = socket.next() => match msg.context("Gateway disconnected")?? {
                    Message::Text(line) => {
                        let data: Value = serde_json::from_str(&line)?;
                        match field(&data,"type")? {
                            "state" => posts = self.sync(data)?,
                            "refused" => emit("refused",json!({"reason":"Check membership and transmit permission"}))?,
                            _ => match self.incoming(data) {
                                Ok(p) => posts = p,
                                Err(_) => emit("rejected",json!({}))?,
                            }
                        }
                    }
                    Message::Close(close) => {
                        let code = close.map_or(1005,|v|u16::from(v.code));
                        emit("closed",json!({"code":code}))?;
                        ensure!(code==1000,"Disconnected. Check Operations before restarting.");
                        return Ok(())
                    }
                    _ => timeout(WAIT,socket.flush()).await??
                }
            }
        }
    }
}
