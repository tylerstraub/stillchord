// The credential authenticates the sender. Hails select a listener inside
// the encrypted group, never a second confidentiality boundary.
use super::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    text: String,
    to: Option<String>,
    reply_to: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Transmission {
    v: u8,
    id: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_to: Option<String>,
    text: String,
}

fn id_valid(id: &str) -> bool {
    decode(id).is_ok_and(|b| b.len() == 16)
}

impl Transmission {
    fn check(&self, members: &[String], sender: &str) -> Result<()> {
        ensure!(self.v == 1, "unsupported transmission version");
        ensure!(
            id_valid(&self.id) && self.reply_to.as_deref().is_none_or(id_valid),
            "invalid transmission ID"
        );
        ensure!(
            !self.text.trim().is_empty() && self.text.len() <= 8192,
            "expected 1–8192 bytes of text"
        );
        match &self.to {
            Some(to) => ensure!(
                self.kind == "hail" && to != sender && members.contains(to),
                "hail must address another member"
            ),
            None => ensure!(self.kind == "broadcast", "expected broadcast"),
        }
        Ok(())
    }
}

pub fn seal(input: Value, members: &[String], sender: &str) -> Result<(String, Vec<u8>)> {
    ensure!(
        input.get("to") != Some(&Value::Null),
        "missing hail recipient"
    );
    let Draft { text, to, reply_to } = serde_json::from_value(input)?;
    let mut id = [0u8; 16];
    getrandom::fill(&mut id).map_err(|_| anyhow::anyhow!("randomness unavailable"))?;
    let packet = Transmission {
        v: 1,
        id: B64.encode(id),
        kind: if to.is_some() { "hail" } else { "broadcast" }.into(),
        text,
        to,
        reply_to,
    };
    packet.check(members, sender)?;
    let bytes = serde_json::to_vec(&packet)?;
    ensure!(bytes.len() <= 12288, "encoded transmission exceeds 12 KiB");
    Ok((packet.id, bytes))
}

pub fn open(bytes: &[u8], members: &[String], sender: &str, our_id: &str) -> Result<Value> {
    ensure!(bytes.len() <= 12288, "oversized transmission");
    let packet: Transmission =
        serde_json::from_slice(bytes).context("expected STILLCHORD v1 transmission")?;
    packet.check(members, sender)?;
    if !our_id.is_empty() && packet.to.as_deref().is_some_and(|id| id != our_id) {
        return Ok(json!({"ignored":true}));
    }
    let mut event = serde_json::to_value(packet)?;
    event["sender"] = json!(sender);
    Ok(event)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wire_contract() {
        let sample =
            r#"{"v":1,"id":"AQIDBAUGBwgJCgsMDQ4PEA","type":"broadcast","text":"Signal check."}"#;
        let peers = vec!["echo".to_owned(), "flux".to_owned()];
        let packet = open(sample.as_bytes(), &peers, "echo", "flux").unwrap();
        assert_eq!(packet["sender"], "echo");
        for invalid in [
            sample.replace("\"v\":1", "\"v\":2"),
            sample.replace("\"v\":1", "\"v\":1,\"v\":1"),
            sample.replace("\"v\":1", "\"v\":1,\"sender\":\"other\""),
            sample.replace("broadcast", "hail"),
            sample.replace("AQID", ""),
            "plain text".into(),
        ] {
            assert!(open(invalid.as_bytes(), &peers, "echo", "flux").is_err());
        }
    }
}
