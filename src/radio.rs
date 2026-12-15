// A single foreground connection owns the profile. Only local stdin can
// issue commands. Untrusted relay data can only reach the MLS open path.
use super::*;
use futures_util::{SinkExt, StreamExt};
use std::{
    fs,
    io::{BufRead, Write},
    os::unix::fs::PermissionsExt,
    time::Duration,
};
use tokio::{sync::mpsc, time::timeout};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{
        client::IntoClientRequest,
        http::{HeaderValue, Uri},
        protocol::{frame::coding::CloseCode, CloseFrame, WebSocketConfig},
        Message,
    },
};
use zeroize::Zeroizing;

const WAIT: Duration = Duration::from_secs(10);
pub(super) fn emit(event: &str, mut data: Value) -> Result<()> {
    data["event"] = json!(event);
    let mut out = io::stdout().lock();
    writeln!(out, "{data}")?;
    out.flush()?;
    Ok(())
}

pub(super) fn read_commands() -> mpsc::Receiver<Value> {
    let (tx, rx) = mpsc::channel(8);
    std::thread::spawn(move || {
        let mut input = io::stdin().lock();
        loop {
            let mut line = vec![];
            match input.by_ref().take(100001).read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(n) if n > 100000 => {
                    let _ = tx.blocking_send(Value::Null);
                    break;
                }
                _ => {
                    if tx
                        .blocking_send(serde_json::from_slice(&line).unwrap_or(Value::Null))
                        .is_err()
                    {
                        break;
                    }
                }
            }
        }
    });
    rx
}

// Re-read the authenticated snapshot for each operation so a failed
// verification cannot leave mutations in the next operation's store.
fn apply(profile: &Profile, cmd: &str, data: Value) -> Result<Option<Value>> {
    let p = Store::default();
    let mut s = profile.load(&p)?;
    let result = match execute(&p, &mut s, cmd, data) {
        Ok(out) => out,
        Err(err) if cmd == "status" => return Err(err),
        Err(_) if cmd == "open" => {
            emit("rejected", json!({}))?;
            return Ok(None);
        }
        Err(_) => {
            emit("declined", json!({"operation":cmd}))?;
            return Ok(None);
        }
    };
    // A disk or snapshot failure must stop the process, never look like
    // bad input from the network or an invalid local command.
    if cmd != "status" {
        profile.save(&p, &mut s)?
    }
    Ok(Some(result))
}

pub(super) type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn transmit(socket: &mut Socket, profile: &Profile, data: Value) -> Result<()> {
    let single = data.as_object().is_some_and(|o| o.len() == 1);
    let (action, input) = if single && data.get("add").is_some() {
        ("add", data["add"].clone())
    } else if single && data.get("remove").is_some() {
        ("remove", data["remove"].clone())
    } else {
        ("seal", data)
    };
    let Some(mut result) = apply(profile, action, input)? else {
        return Ok(());
    };
    let bytes = frame(&result, "frame")?;
    let id = result["id"].clone();
    if action != "seal" {
        result["delivery"] = json!("unknown");
        emit("update", result)?;
    }
    timeout(WAIT, socket.send(Message::binary(bytes))).await??;
    if action == "seal" {
        emit("submitted", json!({"id":id,"delivery":"unknown"}))?;
    }
    Ok(())
}

fn receive(profile: &Profile, bytes: &[u8]) -> Result<bool> {
    let Some(result) = apply(profile, "open", json!({"frame":B64.encode(bytes)}))? else {
        return Ok(false);
    };
    if result["ignored"] == true {
        return Ok(false);
    }
    let removed = result["removed"] == true;
    let event = if result["type"] == "hail" {
        "hail"
    } else if result.get("sender").is_some() {
        "received"
    } else {
        "membership"
    };
    emit(event, result)?;
    Ok(removed)
}

pub(super) async fn sign_off(socket: &mut Socket) -> Result<()> {
    socket
        .close(Some(CloseFrame {
            code: CloseCode::Normal,
            reason: "".into(),
        }))
        .await?;
    while let Some(msg) = socket.next().await {
        if let Message::Close(Some(frame)) = msg? {
            ensure!(frame.code == CloseCode::Normal, "abnormal close");
            return emit("closed", json!({"code":1000,"delivery":"unknown"}));
        }
    }
    bail!("missing close reply")
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!(
        args.len() == 5,
        "expected PROFILE listen ACCESS_FILE WSS_ORIGIN"
    );
    let profile = Profile::open(Path::new(&args[1]), false)?;
    let status = apply(&profile, "status", Value::Null)?.context("missing profile status")?;
    ensure!(
        status["members"].is_array(),
        "create or join a channel first"
    );
    let origin = args[4].as_str();
    let uri: Uri = origin.parse()?;
    ensure!(
        uri.path() == "/"
            && uri.query().is_none()
            && uri.authority().is_some_and(|a| !a.as_str().contains('@'))
            && (uri.scheme_str() == Some("wss")
                || (uri.scheme_str() == Some("ws") && uri.host() == Some("127.0.0.1"))),
        "expected trusted wss:// origin"
    );
    let info = fs::symlink_metadata(&args[3]).context("access file unavailable")?;
    ensure!(
        info.is_file() && info.len() <= 128 && info.permissions().mode() & 0o077 == 0,
        "use a private access file (0600)"
    );
    let secret = Zeroizing::new(fs::read_to_string(&args[3])?);
    let key = secret.trim();
    ensure!(
        key.len() == 43
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
        "invalid relay access file"
    );
    let mut req = format!(
        "{}/v1/{}",
        origin.trim_end_matches('/'),
        field(&status, "route")?
    )
    .into_client_request()?;
    let mut authorization = HeaderValue::from_str(&format!("Bearer {key}"))?;
    authorization.set_sensitive(true);
    req.headers_mut().insert("authorization", authorization);
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(session(req, profile, status))
}

async fn session(
    req: tokio_tungstenite::tungstenite::http::Request<()>,
    profile: Profile,
    status: Value,
) -> Result<()> {
    let config = WebSocketConfig::default()
        .max_frame_size(Some(16384))
        .max_message_size(Some(16384));
    let (mut socket, _) = timeout(WAIT, connect_async_with_config(req, Some(config), true))
        .await
        .context("relay connection timed out")?
        .map_err(|e| match e {
            tokio_tungstenite::tungstenite::Error::Http(r) => {
                anyhow::anyhow!("relay refused connection ({})", r.status())
            }
            _ => anyhow::anyhow!("connection failed, check the relay address, TLS and network"),
        })?;
    emit("ready", status)?;
    let mut commands = read_commands();
    loop {
        let message = tokio::select! {
            command = commands.recv() => {
                let Some(data) = command else { break };
                transmit(&mut socket, &profile, data).await?;
                continue;
            }
            message = socket.next() => message.context("relay disconnected")??,
        };
        match message {
            Message::Binary(bytes) => {
                if receive(&profile, &bytes)? {
                    break;
                }
            }
            Message::Ping(_) => timeout(WAIT, socket.flush()).await??,
            Message::Pong(_) => {}
            Message::Close(close) => {
                let code = close.map_or(1005, |c| u16::from(c.code));
                let _ = timeout(WAIT, socket.flush()).await;
                emit("closed", json!({"code":code,"delivery":"unknown"}))?;
                ensure!(code == 1000, "relay closed the connection");
                return Ok(());
            }
            _ => emit("rejected", json!({}))?,
        }
    }
    timeout(WAIT, sign_off(&mut socket))
        .await
        .context("close timed out")?
}
