// Agent queries never reach the gateway. Filter before searching or returning
// snippets, and keep each integration's progress separate from MLS progress.
use super::*;
use journal::Records;
use serde::Deserialize;
use std::time::{SystemTime, UNIX_EPOCH};

const DAY: u64 = 86_400_000;
const MAX_SCAN: usize = 512;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Query {
    op: String,
    channel: Option<String>,
    profile: Option<String>,
    request: Option<String>,
    consumer: Option<String>,
    through: Option<u64>,
    after: Option<u64>,
    before: Option<u64>,
    limit: Option<usize>,
    text: Option<String>,
    id: Option<String>,
    sender: Option<String>,
    reply_to: Option<String>,
    since: Option<u64>,
    until: Option<u64>,
}

pub(super) fn select_channel<'a>(
    channels: &'a [Channel],
    name: Option<&str>,
) -> Result<&'a Channel> {
    if name.is_none() && channels.len() == 1 {
        return Ok(&channels[0]);
    }
    let name = name
        .context("Specify a channel name or ID")?
        .trim_start_matches('#');
    let info = resolve(channels.iter().map(|c| &c.info), name)?;
    channels
        .iter()
        .find(|c| c.info["id"] == info["id"])
        .context("Channel unavailable")
}

fn visible(item: &Value, id: &str) -> bool {
    item["sender"] == id || item["to"].is_null() || item["to"] == id
}

fn checkpoint(consumer: &str) -> Result<String> {
    ensure!(
        !consumer.is_empty() && consumer.len() <= 64,
        "Use a consumer name of 1–64 bytes"
    );
    Ok(format!(
        "ack/{}",
        B64.encode(Sha256::digest(consumer.as_bytes()))
    ))
}

fn matches(q: &Query, item: &Value) -> bool {
    q.sender.as_ref().is_none_or(|s| item["sender"] == *s)
        && q.id.as_ref().is_none_or(|s| item["id"] == *s)
        && q.reply_to.as_ref().is_none_or(|s| item["reply_to"] == *s)
        && q.since.is_none_or(|t| item["ts"].as_u64() >= Some(t))
        && q.until.is_none_or(|t| item["ts"].as_u64() < Some(t))
        && q.text.as_ref().is_none_or(|s| {
            item["text"]
                .as_str()
                .is_some_and(|v| v.to_lowercase().contains(&s.to_lowercase()))
        })
}

fn query(db: &Records, id: &str, q: Query, start: u64) -> Result<Value> {
    let head = db.get("cursor")?.and_then(|x| x.as_u64()).unwrap_or(start);
    let floor = db.get("expired")?.and_then(|x| x.as_u64()).unwrap_or(start);
    let mut result = json!({"head":head,"expired_through":floor,"request":q.request,"op":q.op});
    let unread = q.op == "unread";
    let mut after = q.after.unwrap_or(start);
    if unread || q.op == "ack" {
        ensure!(
            q.text.is_none()
                && q.id.is_none()
                && q.sender.is_none()
                && q.reply_to.is_none()
                && q.since.is_none()
                && q.until.is_none()
                && q.before.is_none()
                && q.after.is_none(),
            "Use unfiltered unread pages. Ack through, then repeat unread without after."
        );
        let consumer = q.consumer.as_deref().context("Specify a consumer")?;
        let key = checkpoint(consumer)?;
        let previous = db.get(&key)?.and_then(|x| x.as_u64()).unwrap_or(start);
        result["consumer"] = json!(consumer);
        result["acknowledged"] = json!(previous);
        result["truncated"] = json!(previous < floor);
        if q.op == "ack" {
            let through = q.through.context("Specify through")?;
            ensure!(
                through >= previous && through <= head,
                "Checkpoint must advance within local history"
            );
            db.put(&key, &json!(through))?;
            result["acknowledged"] = json!(through);
            return Ok(result);
        }
        after = after.max(previous);
    }
    match q.op.as_str() {
        "get" => ensure!(q.id.is_some(), "Specify a message ID"),
        "history" | "unread" | "search" => {}
        _ => bail!("Expected history, search, get, unread or ack"),
    }
    ensure!(q.through.is_none(), "Only ack accepts through");
    let limit = q.limit.unwrap_or(25);
    ensure!((1..=100).contains(&limit), "Limit must be 1–100");
    let before = q.before.unwrap_or(u64::MAX);
    let ascending = unread || q.after.is_some();
    let mut items = vec![];
    let mut scanned = 0;
    let mut bytes = 0;
    let mut last = None;
    db.events(after, before, ascending, |item| {
        if scanned == MAX_SCAN || items.len() == limit || bytes >= 192_000 {
            result[if ascending {
                "next_after"
            } else {
                "next_before"
            }] = json!(last);
            return Ok(false);
        }
        scanned += 1;
        last = item["seq"].as_u64();
        if visible(&item, id) && (!unread || item["sender"] != id) && matches(&q, &item) {
            bytes += serde_json::to_vec(&item)?.len();
            items.push(item);
        }
        Ok(true)
    })?;
    if unread {
        result["has_more"] = json!(result["next_after"].is_number());
        result["through"] = result["next_after"]
            .as_u64()
            .map_or(json!(head), |n| json!(n));
    }
    result["items"] = Value::Array(items);
    Ok(result)
}

pub(super) fn maintain(db: &Records) -> Result<()> {
    expire(
        db,
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64,
    )
}

fn expire(db: &Records, now: u64) -> Result<()> {
    let cutoff = now.saturating_sub(30 * DAY);
    let mut expired = Vec::new();
    db.events(0, u64::MAX, true, |event| {
        if event["ts"].as_u64().context("Missing timestamp")? > cutoff {
            return Ok(false);
        }
        expired.push(event["seq"].as_u64().context("Missing sequence")?);
        Ok(true)
    })?;
    for seq in &expired {
        db.remove(&format!("event/{seq:020}"))?;
    }
    if let Some(seq) = expired.last() {
        db.put("expired", &json!(seq))?;
    }
    Ok(())
}

impl Channel {
    pub(super) fn remember(&self, agent: &str, time: u64) -> Result<()> {
        let c = &self.info;
        let info = json!({"id":c["id"],"profile":c["profile"],"name":c["name"],"start":c["start"],"agent":agent});
        Journal::open(&self.path, false)?.transaction(|db| {
            if db.get("binding")?.as_ref() != Some(&info) {
                db.put("binding", &info)?;
            }
            db.put("last_sync", &json!(time))?;
            maintain(db)
        })
    }
}

fn answer(channels: &[Channel], agent: &str, input: Value, offline: bool) -> Result<Value> {
    let q: Query = serde_json::from_value(input).context("Invalid inbox query")?;
    if q.op == "channels" {
        let items:Vec<_>=channels.iter().map(|c|json!({"channel":c.info["id"],"name":c.info["name"],"profile":c.info["profile"]})).collect();
        return Ok(json!({"offline":offline,"op":q.op,"request":q.request,"items":items}));
    }
    let c = if let Some(profile) = q.profile.as_ref() {
        ensure!(q.channel.is_none(), "Select a channel or a profile");
        channels
            .iter()
            .find(|c| c.info["profile"] == *profile)
            .context("Unknown profile")?
    } else {
        select_channel(channels, q.channel.as_deref())?
    };
    let start = c.info["start"].as_u64().context("Missing join boundary")?;
    let mut result = Journal::open(&c.path, false)?.transaction(|db| {
        maintain(db)?;
        let mut result = query(db, agent, q, start)?;
        result["last_sync"] = db.get("last_sync")?.unwrap_or(Value::Null);
        Ok(result)
    })?;
    result["channel"] = c.info["id"].clone();
    result["offline"] = json!(offline);
    Ok(result)
}

pub(super) fn respond(
    channels: &[Channel],
    agent: &str,
    input: Value,
    offline: bool,
) -> Result<()> {
    let request = input["request"].clone();
    match answer(channels, agent, input, offline) {
        Ok(value) => emit("result", value),
        Err(e) => emit(
            "declined",
            json!({"request":request,"reason":e.to_string()}),
        ),
    }
}

pub(super) fn offline(path: &Path, agent: &str) -> Result<()> {
    let mut channels = vec![];
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() || !uuid(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let path = entry.path();
        if !path.join("journal.db").is_file() {
            continue;
        }
        let Some(info) = Journal::open(&path, false)?.transaction(|db| {
            maintain(db)?;
            db.get("binding")
        })?
        else {
            continue;
        };
        if info["agent"] == agent && info["profile"] == entry.file_name().to_string_lossy().as_ref()
        {
            channels.push(Channel { path, info });
        }
    }
    let mut stdin = io::stdin().lock();
    loop {
        let mut line = vec![];
        let count = stdin.by_ref().take(100001).read_until(b'\n', &mut line)?;
        if count == 0 {
            break;
        }
        ensure!(count <= 100000, "Oversized query");
        respond(
            &channels,
            agent,
            serde_json::from_slice(&line).unwrap_or(Value::Null),
            true,
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expiry_marks_unread_gaps_and_keeps_transport_progress() -> Result<()> {
        let path = env::temp_dir().join(B64.encode(random::<16>()?));
        let mut journal = Journal::open(&path, true)?;
        journal.transaction(|db| {
            for seq in 1..=3 {
                db.put(
                    &format!("event/{seq:020}"),
                    &json!({"seq":seq,"ts":DAY*seq,
                    "text":"test","sender":"peer"}),
                )?;
            }
            db.put("cursor", &json!(4))?;
            db.put(&checkpoint("current")?, &json!(2))?;
            expire(db, 32 * DAY)?;
            let unread = |consumer: &str| {
                query(
                    db,
                    "local",
                    serde_json::from_value(json!({"op":"unread","consumer":consumer}))?,
                    0,
                )
            };
            let late = unread("late")?;
            assert_eq!(late["head"], 4);
            assert_eq!(late["expired_through"], 2);
            assert_eq!(late["truncated"], true);
            assert_eq!(late["items"].as_array().unwrap().len(), 1);
            assert_eq!(late["items"][0]["seq"], 3);
            assert_eq!(unread("current")?["truncated"], false);
            Ok(())
        })?;
        drop(journal);
        fs::remove_dir_all(path)?;
        Ok(())
    }
}
