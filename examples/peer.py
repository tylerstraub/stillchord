"""One invocation per packet. All configuration comes from the isolated trial."""
import base64
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from reader import verify, parse

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def check(ok, reason="format"):
    if not ok:
        raise ValueError(reason)


def encode(raw):
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode(value, size=None):
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    check(value == encode(raw) and (size is None or len(raw) == size))
    return raw


def compact(value):
    return json.dumps(value, separators=(",", ":"), allow_nan=False)


def did(key):
    return "did:example:" + decode(key, 32).hex()


def send(ident, end, ref=None):
    body = {"queries": [{"feature-type": "protocol", "match": base + "*"}]}
    if ref:
        body = {"disclosures": [] if cfg.get("empty") else [{"feature-type": "protocol", "id": echo}]}
    msg = {"id": ident, "typ": "application/didcomm-plain+json",
           "type": discovery + ("disclose" if ref else "queries"), "body": body,
           "from": did(me), "to": [did(peer)], "created_time": now, "expires_time": end, "realm": realm}
    if ref:
        msg["thid"] = ref
    h, payload = (encode(compact(obj).encode()) for obj in (header, msg))
    sig = encode(key.sign((h + "." + payload).encode()))
    return compact(dict(payload=payload, signatures=[dict(protected=h, header={"kid": did(me)+"#key-1"}, signature=sig)]))


def exchange():
    if action == "issue":
        ident, end = encode(secrets.token_bytes(16)), now + 60
        wire = send(ident, end)
        db.execute("INSERT INTO pending VALUES(?,?,?,?)", (scope, ident, wire, end))
        return dict(wire=wire, id=ident)

    wire = cfg["wire"]
    context = dict(wire=wire, sender=peer, recipient=me, realm=realm, now=now, kind="queries")
    ref = None
    if action == "accept":
        ref = cfg["expected"]
        row = db.execute("SELECT deadline FROM pending WHERE scope=? AND id=?", (scope, ref)).fetchone()
        check(row, "pending")
        context.update(kind="disclose", expected=ref, deadline=row[0])
    protocols = verify(context)
    msg = parse(decode(parse(wire)["payload"]).decode())
    ident = msg["id"]
    old = db.execute("SELECT wire,reply FROM seen WHERE scope=? AND id=?", (scope, ident)).fetchone()
    if old:
        check(old[0] == wire, "conflict")
        return dict(status="retry", wire=old[1])
    reply = None
    if ref:
        db.execute("DELETE FROM pending WHERE scope=? AND id=?", (scope, ref))
    else:
        reply = send(encode(secrets.token_bytes(16)), msg["expires_time"], ident)
    db.execute("INSERT INTO seen VALUES(?,?,?,?)", (scope, ident, wire, reply))
    return dict(status="accepted", wire=reply, protocols=protocols)


def run():
    if action == "init":
        fresh = Ed25519PrivateKey.generate()
        with open("seed", "xb", opener=lambda p, f: os.open(p, f, 0o600)) as f:
            f.write(fresh.private_bytes_raw())
        with sqlite3.connect("state") as state:
            state.executescript("""
                CREATE TABLE pending(scope,id,wire,deadline,PRIMARY KEY(scope,id));
                CREATE TABLE seen(scope,id,wire,reply,PRIMARY KEY(scope,id));
                CREATE TABLE clock(last INTEGER);
                INSERT INTO clock VALUES(0);
            """)
        return dict(key=encode(fresh.public_key().public_bytes_raw()))
    global key, me, peer, scope, db, header
    key = Ed25519PrivateKey.from_private_bytes(Path("seed").read_bytes())
    me, peer = encode(key.public_key().public_bytes_raw()), cfg["peer"]
    check(me != peer)
    scope = compact(["discovery", me, peer, realm])
    header = dict(typ="application/didcomm-signed+json", alg="EdDSA")
    check(action in ("issue", "answer", "accept"))
    check(Path("state").is_file(), "missing-state")
    db = sqlite3.connect("file:state?mode=rw", uri=True)
    with db:
        db.execute("BEGIN IMMEDIATE")
        check(now >= db.execute("SELECT last FROM clock").fetchone()[0], "time")
        result = exchange()
        db.execute("UPDATE clock SET last=?", (now,))
        if cfg.get("crashBeforeCommit"):
            os._exit(77)
        return result



cfg = json.load(sys.stdin)
action = cfg["action"]
now, realm = cfg["now"], cfg["realm"]
discovery = "https://didcomm.org/discover-features/2.0/"
base = "https://example.invalid/"
echo = base + "echo/1.0"
try:
    print(compact(run()))
except InvalidSignature:
    print('{"error":"signature"}')
except (ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError) as exc:
    print(compact(dict(error=str(exc) if type(exc) is ValueError else "format")))
