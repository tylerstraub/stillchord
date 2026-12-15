// One foreground radio per character. The gateway controls admission and
// routing. MLS and ephemeral browser encryption stay on the endpoints.
mod delivery;
mod inbox;
mod monitor;
use super::*;
use aes_gcm::{
    aead::{Aead, OsRng, Payload},
    Aes256Gcm, KeyInit,
};
use futures_util::{SinkExt, StreamExt};
use journal::Journal;
use p256::{ecdh::EphemeralSecret, PublicKey};
use radio::{emit, Socket};
use std::{collections::HashSet, time::Instant};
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
    if args[1] == "inbox" {
        return inbox::offline(&path, &id);
    }
    let host = field(&cfg, "origin")?;
    origin(host)?;
    let mut req = format!("{host}/agent").into_client_request()?;
    let mut auth = HeaderValue::from_str(&format!("Bearer {}", field(&cfg, "token")?))?;
    auth.set_sensitive(true);
    req.headers_mut().insert("authorization", auth);
    req.headers_mut()
        .insert("x-radio-version", HeaderValue::from_static("4"));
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
        let mut radio=Radio{id,path,channels:vec![],watching:HashSet::new(),last:Value::Null,
            snapshot: Value::Null, clock:Instant::now(), waiting:HashSet::new(), installing: HashSet::new(), sent:HashSet::new()};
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
        Journal::open(&self.path, op == "init")?.apply(op, input, None, |_, _| Ok(()))
    }
    fn cached(&self, file: &str, op: &str, input: Value) -> Result<Value> {
        Journal::open(&self.path, false)?.apply(op, input, Some(file), |_, _| Ok(()))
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
        if self.path.try_exists()? {
            return self.apply(id, posts, "status");
        }
        ensure!(
            matches!(field(&self.info, "stage")?, "creating" | "pairing"),
            "Existing profile required"
        );
        // Hold the character lock across creation. Do not expose a path or
        // emit a card until the first complete enrollment is durable.
        let parent = self.path.parent().context("Missing profile parent")?;
        let staging = parent.join(format!(".enroll-{}", B64.encode(random::<16>()?)));
        DirBuilder::new().mode(0o700).create(&staging)?;
        let fresh = Channel {
            path: staging.join("profile"),
            info: self.info.clone(),
        };
        let mut buffered = Vec::new();
        let result = (|| -> Result<bool> {
            let ready = fresh.apply(id, &mut buffered, "init")?;
            File::open(&fresh.path)?.sync_all()?;
            fs::rename(&fresh.path, &self.path)?;
            File::open(parent)?.sync_all()?;
            posts.extend(buffered);
            Ok(ready)
        })();
        // Only this invocation's unpublished temporary files can remain here.
        fs::remove_dir_all(staging)?;
        result
    }
    fn apply(&self, id: &str, posts: &mut Vec<Value>, operation: &str) -> Result<bool> {
        let c = &self.info;
        let mut state = self.call(operation, Value::Null)?;
        match field(c, "stage")? {
            "creating" => {
                if state["offer"].is_null() {
                    state = self.call("create", Value::Null)?;
                }
                posts.push(json!({"type":"created","channel":c["id"],"offer":state["offer"]}));
                return Ok(false);
            }
            "pairing" => {
                let card = self.cached("card", "card", c["offer"].clone())?;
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
        let last = self.cursor()?;
        let head = c["head"].as_u64().context("Missing channel head")?;
        ensure!(last <= head, "Gateway behind local history");
        if last < head {
            posts.push(
                json!({"type":"resume","channel":c["id"],"identity":state["identity"],
                "after":last,"profile":c["profile"]}),
            );
            return Ok(false);
        }
        let epoch = c["epoch"].as_u64().context("Missing epoch")?;
        let job = &c["job"];
        let file = format!("commit-{}", epoch.checked_add(1).context("Epoch overflow")?);
        if !job.is_null() && state["epoch"] == epoch + 1 {
            posts.push(json!({"type":"commit","channel":c["id"],"target":job["id"],"update":Journal::open(&self.path,false)?.read(&file)?}));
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
    watching: HashSet<(String, String)>,
    last: Value,
    snapshot: Value,
    clock: Instant,
    waiting: HashSet<String>,
    installing: HashSet<Value>,
    sent: HashSet<String>,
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
            msg["type"] == "state"
                && msg["version"] == 4
                && msg["time"].is_u64()
                && msg["agent"] == self.id
                && msg["name"].is_string(),
            "Unexpected character"
        );
        Ok(())
    }
    fn sync(&mut self, msg: Value) -> Result<Vec<Value>> {
        self.verify(&msg)?;
        self.clock = Instant::now();
        self.snapshot = msg;
        self.refresh()
    }
    fn refresh(&mut self) -> Result<Vec<Value>> {
        let msg = &self.snapshot;
        let mut watching = HashSet::new();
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
                    channel.remember(
                        &self.id,
                        msg["time"].as_u64().context("Missing server time")?,
                    )?;
                    let members: Vec<_> = channel
                        .members()
                        .iter()
                        .map(|m| {
                            json!({"id":m["id"],"name":m["name"],"send":m["send"],
                            "identity":m["identity"],"online":m["online"],"installed":m["installed"]})
                        })
                        .collect();
                    ready.push(json!({"id":c["id"],"name":c["name"],"epoch":c["epoch"],"members":members,"send":channel.member(&self.id)?["send"]}));
                    if let Some(pending) = channel.pending()? {
                        let post = &pending["post"];
                        if self.sent.insert(field(post, "token")?.to_owned()) {
                            posts.push(post.clone());
                        }
                    }
                    for viewer in channel.viewers() {
                        let subscription = (key.to_owned(), viewer.to_owned());
                        if !self.watching.contains(&subscription) {
                            channel.monitor_page(&self.id, viewer, None, &mut posts)?;
                        }
                        watching.insert(subscription);
                    }
                    self.channels.push(channel);
                }
                Ok(false) => {}
                Err(_) => {
                    let reason = if !channel.path.join("journal.db").is_file() {
                        "Local channel state missing or setup interrupted. Stop and check the original profile directory. Never restore an old snapshot."
                    } else {
                        "Cannot verify membership. Stop and check the original profile and membership updates."
                    };
                    emit(
                        "gap",
                        json!({"channel":c["id"],"name":c["name"],"reason":reason}),
                    )?;
                }
            }
        }
        self.watching = watching;
        // Each peer installation triggers another snapshot. Until ours is
        // reflected, don't spend a send credit repeating the same ack.
        // The set is scoped to this connection and only pending epochs.
        let mut installing = HashSet::new();
        posts.retain(|post| {
            if post["type"] == "installed" {
                installing.insert(post.clone());
                return !self.installing.contains(post);
            }
            post["type"] != "resume"
                || self
                    .waiting
                    .insert(post["profile"].as_str().unwrap().to_owned())
        });
        self.installing = installing;
        let status = json!({"agent":self.id,"name":msg["name"],"channels":ready});
        if status != self.last {
            emit("ready", status.clone())?;
            self.last = status;
        }
        Ok(posts)
    }
    fn draft(&self, msg: Value) -> Result<(Vec<Value>, Value)> {
        let c = inbox::select_channel(
            &self.channels,
            msg.get("channel")
                .map(|_| field(&msg, "channel"))
                .transpose()?,
        )?;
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
        let since = self.snapshot["time"]
            .as_u64()
            .context("No server time")?
            .saturating_add(self.clock.elapsed().as_millis() as u64);
        let post = c.seal(&self.id, input, to.clone(), since)?;
        let mut receipt = json!({"id":post["token"],"channel":c.info["id"],"delivery":"unknown"});
        let event = json!({"to":to,"reply_to":msg["reply_to"]});
        for key in ["to", "reply_to"] {
            if !event[key].is_null() {
                receipt[key] = event[key].clone();
            }
        }
        Ok((vec![post], receipt))
    }
    fn incoming(&mut self, msg: Value) -> Result<Vec<Value>> {
        let channel = field(&msg, "channel")?;
        let Some(info) = self.snapshot["channels"]
            .as_array_mut()
            .context("Missing channels")?
            .iter_mut()
            .find(|c| c["id"] == channel && c["stage"] == "active")
        else {
            return Ok(vec![]);
        };
        let profile = field(info, "profile")?.to_owned();
        let c = Channel {
            path: self.path.join(&profile),
            info: info.clone(),
        };
        if msg["type"] == "page" {
            if msg["profile"] != profile || !self.waiting.remove(&profile) {
                return Ok(vec![]);
            }
            let events = msg["events"].as_array().context("Missing events")?;
            let cursor = c.cursor()?;
            ensure!(
                msg["after"] == cursor && !events.is_empty(),
                "History expired or unavailable"
            );
            for entry in events {
                c.ingest(&self.id, entry, true)?;
                if let Some(token) = entry["token"].as_str() {
                    self.sent.remove(token);
                }
            }
            return self.refresh();
        }
        ensure!(msg["type"] == "frame", "Unexpected event");
        let seq = msg["seq"].as_u64().context("Missing sequence")?;
        info["head"] = json!(seq.max(info["head"].as_u64().context("Missing head")?));
        if self.waiting.contains(&profile) {
            return Ok(vec![]);
        }
        let mut posts = vec![];
        if let Some(event) = c.ingest(&self.id, &msg, false)? {
            if let Some(token) = msg["token"].as_str() {
                self.sent.remove(token);
            }
            for viewer in c.viewers() {
                c.watch(&self.id, viewer, &event, &mut posts)?;
            }
        }
        Ok(posts)
    }
    fn refused(&mut self, msg: &Value) -> Result<()> {
        if let Some(token) = msg["token"].as_str() {
            self.sent.remove(token);
            if let Some(c) = self
                .channels
                .iter()
                .find(|c| c.info["id"] == msg["channel"])
            {
                c.refuse(&msg["token"])?;
            }
        }
        if msg["request"] == "resume" {
            self.waiting.clear();
            emit(
                "gap",
                json!({"channel":msg["channel"], "reason":msg["reason"]}),
            )?;
            bail!("Could not recover channel");
        }
        emit(
            "refused",
            json!({"channel":msg["channel"],"id":msg["token"],"reason":msg["reason"]}),
        )
    }
    async fn session(&mut self, socket: &mut Socket, first: Value) -> Result<()> {
        let mut posts = self.sync(first)?;
        let mut commands = radio::read_commands();
        let mut submission = None;
        loop {
            for p in posts.drain(..) {
                if p["type"] == "resume" {
                    tokio::time::sleep(Duration::from_millis(90)).await;
                }
                timeout(WAIT, socket.send(Message::Text(p.to_string().into()))).await??;

                if let Some(receipt) = submission.take() {
                    emit("submitted", receipt)?;
                }
            }
            tokio::select! {
                cmd = commands.recv() => {
                    let Some(input) = cmd else {
                        return timeout(WAIT,radio::sign_off(socket)).await?;
                    };
                    if input.get("op").is_some() {
                        inbox::respond(&self.channels,&self.id,input,false)?;
                        continue;
                    }
                    match self.draft(input) {
                        Ok((frames,receipt)) => { self.sent.insert(field(&receipt,"id")?.to_owned()); posts = frames; submission = Some(receipt); },
                        Err(e) => emit("declined",json!({"reason":e.to_string()}))?,
                    }
                }
                msg = socket.next() => match msg.context("Gateway disconnected")?? {
                    Message::Text(line) => {
                        let data: Value = serde_json::from_str(&line)?;
                        match field(&data,"type")? {
                            "state" => posts = self.sync(data)?,
                            "older" => {
                                if let Some(c)=self.channels.iter().find(|c|c.info["id"]==data["channel"]) {
                                    let viewer=field(&data,"viewer")?;
                                    if c.viewers().any(|v| v==viewer) {
                                        c.monitor_page(&self.id, viewer,Some(data["before"].as_u64().context("Invalid boundary")?),&mut posts)?;
                                    }
                                }
                            }
                            "refused" => self.refused(&data)?,
                            _ => {
                                let channel=data["channel"].clone();
                                match self.incoming(data) {
                                    Ok(p) => posts = p,
                                    Err(e) => {
                                        emit("gap",json!({"channel":channel,"reason":"History could not be verified. Stop and reconcile."}))?;
                                        return Err(e);
                                    }
                                }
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_enrollment_never_publishes_partial_profiles() -> Result<()> {
        let root = env::temp_dir().join(B64.encode(random::<16>()?));
        private_dir(&root)?;
        let channel = Channel {
            path: root.join("new"),
            info: json!({"stage":"pairing","id":"fixture","offer":{}}),
        };
        // A rejected offer fails after the initial key is generated.
        let mut posts = vec![];
        let failed = channel.sync("local", &mut posts);
        let visible = channel.path.exists();
        let active = Channel {
            path: root.join("lost"),
            info: json!({"stage":"active","id":"lost"}),
        };
        let missing = active.sync("local", &mut posts);
        let replaced = active.path.exists();
        fs::remove_dir_all(root)?;
        assert!(
            failed.is_err() && !visible && posts.is_empty(),
            "partial enrollment was published"
        );
        assert!(
            missing.is_err() && !replaced,
            "missing active profile was recreated"
        );
        Ok(())
    }
}
