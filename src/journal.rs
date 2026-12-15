// One database per managed membership. SQLite sees record addresses and
// lengths only. The encrypted snapshot and all side effects commit together.
use super::*;
use rusqlite::{Connection, OpenFlags, OptionalExtension, Transaction};
use std::fs;

const SNAPSHOT: &str = "mls";

pub struct Journal {
    db: Connection,
    profile: Profile,
}

pub struct Records<'a> {
    tx: Transaction<'a>,
    profile: &'a Profile,
}

impl Records<'_> {
    fn raw(&self, key: &str) -> Result<Option<Vec<u8>>> {
        Ok(self
            .tx
            .query_row("SELECT body FROM records WHERE name=?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn get(&self, key: &str) -> Result<Option<Value>> {
        self.raw(key)?
            .map(|v| self.profile.decrypt(&v, key.as_bytes()))
            .transpose()
    }

    pub fn put(&self, key: &str, value: &Value) -> Result<()> {
        ensure!(key != SNAPSHOT, "reserved record");
        self.write(key, self.profile.encrypt(value, key.as_bytes())?)
    }

    pub fn events(
        &self,
        after: u64,
        before: u64,
        ascending: bool,
        mut visit: impl FnMut(Value) -> Result<bool>,
    ) -> Result<()> {
        let order = if ascending { "ASC" } else { "DESC" };
        let mut stmt = self.tx.prepare(&format!(
            "SELECT name,body FROM records WHERE name>? AND name<? ORDER BY name {order}"
        ))?;
        let mut rows = stmt.query([format!("event/{after:020}"), format!("event/{before:020}")])?;
        while let Some(row) = rows.next()? {
            let key: String = row.get(0)?;
            let bytes: Vec<u8> = row.get(1)?;
            let event: Value = self.profile.decrypt(&bytes, key.as_bytes())?;
            if !visit(event)? {
                break;
            }
        }
        Ok(())
    }

    pub fn remove(&self, key: &str) -> Result<()> {
        ensure!(key != SNAPSHOT, "reserved record");
        self.tx
            .execute("DELETE FROM records WHERE name=?1", [key])?;
        Ok(())
    }

    fn write(&self, key: &str, data: Vec<u8>) -> Result<()> {
        self.tx.execute(
            "INSERT INTO records VALUES(?1,?2)
            ON CONFLICT(name) DO UPDATE SET body=excluded.body",
            (key, data),
        )?;
        Ok(())
    }
}

impl Journal {
    pub fn open(path: &Path, init: bool) -> Result<Self> {
        let profile = Profile::open(path, init)?;
        let old = path.join("state.bin");
        let importing = path.join("importing.bin");
        let retired = path.join("retired.bin");
        let file = path.join("journal.db");
        // Exclude the old executable before creating a second writable
        // ratchet. A crash leaves either the import marker or the published
        // database. Never reimport a retired snapshot after database loss.
        if old.try_exists()? {
            ensure!(
                !file.try_exists()?
                    && !importing.try_exists()?
                    && !retired.try_exists()?
                    && !path.join("pending.bin").try_exists()?,
                "ambiguous profile migration"
            );
            profile.load(&Store::default())?;
            fs::rename(&old, &importing)?;
            fs::File::open(path)?.sync_all()?;
        }
        if importing.try_exists()? {
            ensure!(!retired.try_exists()?, "profile already migrated");
            if !file.try_exists()? {
                let p = Store::default();
                let mut state = profile.restore(&p, &fs::read(&importing)?, b"")?;
                let mut nonce = [0; 16];
                getrandom::fill(&mut nonce)
                    .map_err(|_| anyhow::anyhow!("randomness unavailable"))?;
                let tmp = path.join(format!(".migration-{}", B64.encode(nonce)));
                let mut staging = Self::connect(&tmp, true)?;
                {
                    let records = Records {
                        tx: staging.transaction()?,
                        profile: &profile,
                    };
                    records.write(
                        SNAPSHOT,
                        profile.snapshot(&p, &mut state, SNAPSHOT.as_bytes())?,
                    )?;
                    for entry in fs::read_dir(path)? {
                        let entry = entry?;
                        let name = entry.file_name();
                        let name = name.to_string_lossy();
                        let key = match name.as_ref() {
                            "card.json" => "card",
                            n if n
                                .strip_prefix("commit-")
                                .is_some_and(|v| v.parse::<u64>().is_ok()) =>
                            {
                                n
                            }
                            _ => continue,
                        };
                        ensure!(entry.file_type()?.is_file(), "invalid enrollment record");
                        records.put(key, &serde_json::from_slice(&fs::read(entry.path())?)?)?;
                    }
                    records.tx.commit()?;
                }
                staging.close().map_err(|(_, e)| e)?;
                fs::rename(tmp, &file)?;
                fs::File::open(path)?.sync_all()?;
            }
            fs::rename(importing, retired)?;
            fs::File::open(path)?.sync_all()?;
        }
        let db = Self::connect(&file, init)?;
        Ok(Self { db, profile })
    }

    fn connect(file: &Path, init: bool) -> Result<Connection> {
        let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW;
        if init {
            flags |= OpenFlags::SQLITE_OPEN_CREATE;
        }
        let db = Connection::open_with_flags(file, flags)?;
        db.execute_batch("PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;")?;
        if init {
            db.execute_batch("CREATE TABLE IF NOT EXISTS records(name TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID")?;
        }
        Ok(db)
    }

    fn records(&mut self) -> Result<Records<'_>> {
        Ok(Records {
            tx: self.db.transaction()?,
            profile: &self.profile,
        })
    }

    pub fn transaction<T>(&mut self, f: impl FnOnce(&Records) -> Result<T>) -> Result<T> {
        let db = self.records()?;
        let value = f(&db)?;
        db.tx.commit()?;
        Ok(value)
    }

    pub fn get(&mut self, key: &str) -> Result<Option<Value>> {
        self.records()?.get(key)
    }

    pub fn read(&mut self, key: &str) -> Result<Value> {
        self.records()?.get(key)?.context("missing durable record")
    }

    pub fn apply(
        &mut self,
        cmd: &str,
        input: Value,
        cache: Option<&str>,
        effect: impl FnOnce(&Records, &Value) -> Result<()>,
    ) -> Result<Value> {
        let records = self.records()?;
        if let Some(key) = cache {
            if let Some(v) = records.get(key)? {
                return Ok(v);
            }
        }
        // Never reuse a provider after a transaction fails.
        let p = Store::default();
        let previous = records.raw(SNAPSHOT)?;
        let (mut s, output) = if cmd == "init" {
            ensure!(previous.is_none(), "profile already initialized");
            let s = fresh_state(&p)?;
            let out = status(&p, &s)?;
            (s, out)
        } else {
            let mut s = records.profile.restore(
                &p,
                &previous.context("missing MLS state")?,
                SNAPSHOT.as_bytes(),
            )?;
            let out = execute(&p, &mut s, cmd, input)?;
            (s, out)
        };
        if cmd != "status" {
            records.write(
                SNAPSHOT,
                records.profile.snapshot(&p, &mut s, SNAPSHOT.as_bytes())?,
            )?;
        }
        if let Some(key) = cache {
            records.put(key, &output)?;
        }
        effect(&records, &output)?;
        records.tx.commit()?;
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, process::Command};

    fn op(path: &Path, cmd: &str, input: Value) -> Result<Value> {
        Journal::open(path, cmd == "init")?.apply(cmd, input, None, |_, _| Ok(()))
    }

    #[test]
    fn interrupted_import_never_reactivates_retired_keys() -> Result<()> {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).unwrap();
        let path = env::temp_dir().join(B64.encode(nonce));
        let original = local(&path, "init", Value::Null)?;
        fs::rename(path.join("state.bin"), path.join("importing.bin"))?;
        assert_eq!(op(&path, "status", Value::Null)?, original);
        assert!(local(&path, "status", Value::Null).is_err());
        fs::remove_file(path.join("journal.db"))?;
        assert!(op(&path, "status", Value::Null).is_err());
        assert!(path.join("retired.bin").is_file());
        fs::remove_dir_all(path)?;
        Ok(())
    }

    #[test]
    fn interrupted_receive() -> Result<()> {
        let Some(root) = env::var_os("STILLCHORD_CRASH_FIXTURE") else {
            return Ok(());
        };
        let root = Path::new(&root);
        let tx = serde_json::from_slice(&fs::read(root.join("frame"))?)?;
        Journal::open(&root.join("peer"), false)?.apply("observe", tx, None, |db, event| {
            db.put("event/1", event)?;
            db.put("cursor", &json!(1))?;
            // Leave a hot rollback journal; do not unwind or run destructors.
            db.tx.cache_flush()?;
            std::process::exit(73)
        })?;
        bail!("fault injection did not run")
    }

    #[test]
    fn recover_before_and_after_commit() -> Result<()> {
        let mut salt = [0; 16];
        getrandom::fill(&mut salt).unwrap();
        let root = env::temp_dir().join(B64.encode(salt));
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(&root)?;
        let owner = root.join("owner");
        let peer = root.join("peer");
        op(&owner, "init", Value::Null)?;
        op(&peer, "init", Value::Null)?;
        let offer = op(&owner, "create", Value::Null)?;
        let card = op(&peer, "card", offer["offer"].clone())?;
        let add =
            Journal::open(&owner, false)?.apply("add", card, Some("commit-1"), |_, _| Ok(()))?;
        assert_eq!(add, Journal::open(&owner, false)?.read("commit-1")?);
        op(&peer, "join", json!({"welcome":add["welcome"]}))?;
        let draft = json!({"text":"synthetic recovery beacon"});
        let frame = Journal::open(&owner, false)?
            .apply("seal", draft, None, |db, out| db.put("pending", out))?;
        assert_eq!(frame, Journal::open(&owner, false)?.read("pending")?);
        fs::write(root.join("frame"), serde_json::to_vec(&frame)?)?;
        let status = Command::new(env::current_exe()?)
            .args(["--exact", "journal::tests::interrupted_receive"])
            .env("STILLCHORD_CRASH_FIXTURE", &root)
            .status()?;
        assert_eq!(status.code(), Some(73));
        let saved =
            Journal::open(&peer, false)?.apply("observe", frame.clone(), None, |db, event| {
                assert!(db.get("event/1")?.is_none() && db.get("cursor")?.is_none());
                db.put("event/1", event)?;
                db.put("cursor", &json!(1))
            })?;
        assert_eq!(saved["id"], frame["id"]);
        assert_eq!(Journal::open(&peer, false)?.read("event/1")?, saved);
        assert_eq!(Journal::open(&peer, false)?.read("cursor")?, 1);
        assert!(op(&peer, "observe", frame).is_err());
        let bytes = fs::read(peer.join("journal.db"))?;
        assert!(!String::from_utf8_lossy(&bytes).contains("synthetic recovery beacon"));
        fs::remove_dir_all(root)?;
        Ok(())
    }
}
