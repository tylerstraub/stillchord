// Reconcile one gateway membership with its local MLS group. Only publish
// enrollment after the new profile and its first operation are durable.
use super::*;

impl Channel {
    fn call(&self, op: &str, input: Value) -> Result<Value> {
        Journal::open(&self.path, op == "init")?.apply(op, input, None, |_, _| Ok(()))
    }
    fn cached(&self, file: &str, op: &str, input: Value) -> Result<Value> {
        Journal::open(&self.path, false)?.apply(op, input, Some(file), |_, _| Ok(()))
    }
    pub(super) fn members(&self) -> &[Value] {
        self.info["members"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
    }
    pub(super) fn member(&self, id: &str) -> Result<&Value> {
        self.members()
            .iter()
            .find(|m| m["id"] == id)
            .context("Unknown character")
    }
    pub(super) fn sync(&self, id: &str, posts: &mut Vec<Value>) -> Result<bool> {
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
