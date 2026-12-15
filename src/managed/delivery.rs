// Process the same ordered records on a live socket and after a reconnect.
// A replayed event is data for reconciliation, never an instruction to act.
use super::*;

impl Channel {
    pub(super) fn cursor(&self) -> Result<u64> {
        let start = self.info["start"]
            .as_u64()
            .context("Missing join boundary")?;
        let last = Journal::open(&self.path, false)?
            .get("cursor")?
            .unwrap_or(json!(start))
            .as_u64()
            .context("Invalid cursor")?;
        ensure!(last >= start, "Wrong membership");
        Ok(last)
    }

    pub(super) fn pending(&self) -> Result<Option<Value>> {
        Journal::open(&self.path, false)?.get("pending")
    }

    pub(super) fn seal(&self, sender: &str, draft: Value, to: Value, since: u64) -> Result<Value> {
        let c = &self.info;
        let mut post = Value::Null;
        Journal::open(&self.path, false)?.apply("seal", draft.clone(), None, |db, tx| {
            ensure!(
                db.get("pending")?.is_none(),
                "Wait for the previous acceptance"
            );
            post = json!({"type":"frame","channel":c["id"],"epoch":c["epoch"],
                "token":tx["id"],"frame":tx["frame"],"since":since});
            db.put(
                "pending",
                &json!({"post":post,"sender":sender,"text":draft["text"],
                "to":to,"reply_to":draft["reply_to"]}),
            )
        })?;
        Ok(post)
    }

    pub(super) fn refuse(&self, token: &Value) -> Result<()> {
        Journal::open(&self.path, false)?.apply("status", Value::Null, None, |db, _| {
            if db
                .get("pending")?
                .is_some_and(|p| p["post"]["token"] == *token)
            {
                db.remove("pending")?;
            }
            Ok(())
        })?;
        Ok(())
    }

    pub(super) fn ingest(&self, id: &str, entry: &Value, replay: bool) -> Result<Option<Value>> {
        let c = &self.info;
        ensure!(entry["channel"] == c["id"], "Wrong channel");
        let seq = entry["seq"].as_u64().context("Missing sequence")?;
        let last = self.cursor()?;
        if seq <= last {
            return Ok(None);
        }
        ensure!(last.checked_add(1) == Some(seq), "Sequence gap");
        let commit = entry["type"] == "commit";
        let own = entry["sender"] == id;
        let epoch = entry["epoch"].as_u64().context("Missing epoch")?;
        let mut event = None;
        let cmd = match (commit, c["moderator"] == true, own) {
            (true, true, _) | (false, _, true) => "status",
            (true, false, _) => "open",
            _ => "observe",
        };
        Journal::open(&self.path, false)?.apply(cmd, entry.clone(), None, |db, out| {
            if commit {
                ensure!(
                    out["epoch"] == epoch && out["members"].is_array(),
                    "Invalid membership update"
                );
                if c["moderator"] == true {
                    let key = format!("commit-{epoch}");
                    ensure!(
                        db.get(&key)?.context("Missing staged commit")?["frame"] == entry["frame"],
                        "Changed moderator commit"
                    );
                    db.remove(&key)?;
                }
            } else {
                ensure!(
                    entry["type"] == "frame" && entry["ts"].is_u64(),
                    "Invalid message"
                );
                let mut item = if own {
                    let pending = db.get("pending")?.context("Missing local draft")?;
                    let tx = &pending["post"];
                    ensure!(
                        tx["token"] == entry["token"]
                            && tx["frame"] == entry["frame"]
                            && tx["epoch"] == epoch
                            && out["identity"] == entry["identity"],
                        "Changed outgoing message"
                    );
                    db.remove("pending")?;
                    json!({"event":"accepted","id":tx["token"],"text":pending["text"],
                        "to":pending["to"],"reply_to":pending["reply_to"]})
                } else {
                    ensure!(
                        entry["identity"] == out["sender"] && entry["token"] == out["id"],
                        "Sender or transmission mismatch"
                    );
                    let recipients = &entry["recipients"];
                    ensure!(
                        recipients[field(out, "sender")?] == entry["sender"],
                        "Unknown sender"
                    );
                    let mut item = out.clone();
                    if let Some(target) = out["to"].as_str() {
                        item["to"] = json!(field(recipients, target)?);
                        item["event"] = json!("hail");
                    } else {
                        item["event"] = json!("received");
                    }
                    item
                };
                item["sender"] = entry["sender"].clone();
                item["sender_name"] = entry["name"].clone();
                item["channel"] = c["id"].clone();
                item["channel_name"] = c["name"].clone();
                item["epoch"] = json!(epoch);
                item["seq"] = json!(seq);
                item["ts"] = entry["ts"].clone();
                inbox::maintain(db)?;
                db.put("last_sync", &entry["ts"])?;
                db.put(&format!("event/{seq:020}"), &item)?;
                item["replayed"] = json!(replay);
                event = Some(item);
            }
            db.put("cursor", &json!(seq))
        })?;
        if let Some(item) = &event {
            let kind = field(item, "event")?;
            if kind == "accepted" {
                let mut receipt = item.clone();
                receipt.as_object_mut().unwrap().remove("text");
                emit(kind, receipt)?;
            } else if kind != "hail" || item["to"] == id {
                emit(kind, item.clone())?;
            }
        }
        Ok(event)
    }
}
