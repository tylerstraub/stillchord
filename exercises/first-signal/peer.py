"""One invocation per packet. All configuration comes from the isolated trial."""
import base64
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
import uuid

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def check(ok, reason="format"):
    if not ok:
        raise ValueError(reason)


def encode(raw):
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode(value, size=None):
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    check(value == encode(raw) and (size is None or len(raw) == size))
    return raw


def unique(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs))
    return result


def parse(raw):
    return json.loads(raw.decode() if isinstance(raw, bytes) else raw, object_pairs_hook=unique)


def compact(value):
    return json.dumps(value, separators=(",", ":"), allow_nan=False)


def did(key):
    return "did:example:" + decode(key, 32).hex()


def payload(sender, target, ident, start, end, realm, op, body, ref):
    if mode == "jwt":
        return dict(iss=sender, aud=target, jti=ident, iat=start, exp=end,
                    realm=realm, op=op, body=body, **({"reply_to": ref} if ref else {}))
    if op == "hello":
        kind = discovery + ("disclose" if ref else "queries")
        content = ({"disclosures": [{"feature-type": "protocol", "id": echo} for _ in body]}
                   if ref else {"queries": [{"feature-type": "protocol", "match": base + "*"}]})
    else:
        kind = (echo if op == "example.echo" else base + "unknown") + ("/reply" if ref else "/request")
        content = {"text": body}
    return {"typ": "application/didcomm-plain+json", "type": kind, "id": ident,
            "from": did(sender), "to": [did(target)], "created_time": start,
            "expires_time": end, "realm": realm, "body": content, **({"thid": ref} if ref else {})}


def sign(message):
    head = encode(compact(header).encode())
    data = compact(message)
    if cfg.get("duplicate"):
        data = '{"realm":"old",' + data[1:]
    data = encode(data.encode())
    sig = encode(key.sign(f"{head}.{data}".encode()))
    if mode == "jwt":
        return f"{head}.{data}.{sig}"
    return compact({"payload": data, "signatures": [{"protected": head, "signature": sig,
                    "header": {"kid": did(me) + "#key-1"}}]})


def unpack(wire):
    check(len(wire.encode()) <= 4096)
    if mode == "jwt":
        head, data, sig = wire.split(".")
    else:
        obj = parse(wire)
        item, = obj["signatures"]
        check(set(obj) == {"payload", "signatures"} and set(item) == {"protected", "header", "signature"})
        check(item["header"] == {"kid": did(peer) + "#key-1"}, "peer")
        head, data, sig = item["protected"], obj["payload"], item["signature"]
    check(parse(decode(head)) == header)
    Ed25519PublicKey.from_public_bytes(decode(peer, 32)).verify(decode(sig, 64), f"{head}.{data}".encode())
    m = parse(decode(data))
    if mode == "jwt":
        ident, start, end = m["jti"], m["iat"], m["exp"]
        ref, op, body = m.get("reply_to"), m["op"], m["body"]
    else:
        ident, start, end = m["id"], m["created_time"], m["expires_time"]
        ref = m.get("thid")
        if m["type"].startswith(discovery):
            op = "hello"
            body = ["example.echo"] * len(m["body"]["disclosures"]) if ref else None
        else:
            check(m["type"].startswith(echo + "/"), "unsupported")
            op, body = "example.echo", m["body"]["text"]
    decode(ident, 16)
    if ref is not None:
        decode(ref, 16)
        check(ref != ident)
    check(type(start) is int and type(end) is int and 0 <= start <= now < end <= start + 300, "time")
    check(m["realm"] == realm and m == payload(peer, me, ident, start, end, realm, op, body, ref), "binding")
    check(op in ("hello", "example.echo"), "unsupported")
    if op == "hello":
        check(body in ([], ["example.echo"]) if ref else body is None)
    else:
        check(type(body) is str)
    return ident, end, ref, op, body


def exchange():
    if action == "issue":
        ident = cfg.get("id", encode(secrets.token_bytes(16)))
        op = cfg.get("op", "hello")
        end = cfg.get("exp", now + 60)
        if not cfg.get("fault"):
            db.execute("INSERT INTO pending VALUES(?,?,?,?)", (scope, ident, op, end))
        wire = sign(payload(me, cfg.get("target", peer), ident, now, end, realm, op,
                            None if op == "hello" else "hello", None))
        return dict(wire=wire, id=ident)

    wire = cfg["wire"]
    ident, end, ref, op, body = unpack(wire)
    check(bool(ref) == (action == "accept"), "direction")
    if ref:
        check(ref == cfg["expected"], "correlation")
    old = db.execute("SELECT wire,reply FROM seen WHERE scope=? AND id=?", (scope, ident)).fetchone()
    if old:
        check(old[0] == wire, "conflict")
        return dict(status="retry", wire=old[1])
    reply = None
    if ref:
        row = db.execute("SELECT op,deadline FROM pending WHERE scope=? AND id=?", (scope, ref)).fetchone()
        check(row and row[0] == op and end <= row[1], "pending")
        db.execute("DELETE FROM pending WHERE scope=? AND id=?", (scope, ref))
    else:
        result = ([] if cfg.get("empty") else ["example.echo"]) if op == "hello" else body
        reply = sign(payload(me, peer, encode(secrets.token_bytes(16)), now, end, realm, op,
                             result, cfg.get("ref", ref or ident)))
    db.execute("INSERT INTO seen VALUES(?,?,?,?)", (scope, ident, wire, reply))
    return dict(status="accepted", wire=reply, body=body)


def a2a():
    if action == "card":
        return dict(wire=compact(dict(name="Echo", description="Echo text", version="1.0.0",
            supportedInterfaces=[dict(url=cfg["url"], protocolBinding="HTTP+JSON", protocolVersion="1.0")],
            capabilities={}, defaultInputModes=["text/plain"], defaultOutputModes=["text/plain"],
            skills=[dict(id="example.echo", name="Echo", description="Echo text", tags=["echo"])])))
    if action == "issue":
        card = parse(cfg["card"])
        check(card["supportedInterfaces"][0] == dict(url=cfg["url"], protocolBinding="HTTP+JSON",
                                                      protocolVersion="1.0"))
        check(card["skills"][0]["id"] == "example.echo")
        text = "hello"
    else:
        msg = parse(cfg["wire"])["message"]
        check(msg["role"] == ("ROLE_AGENT" if action == "accept" else "ROLE_USER"))
        text = msg["parts"][0]["text"]
        if action == "accept":
            return dict(body=text)
    return dict(wire=compact(dict(message=dict(messageId=str(uuid.uuid4()),
                    role="ROLE_USER" if action == "issue" else "ROLE_AGENT", parts=[dict(text=text)]))))


def run():
    if mode == "a2a":
        return a2a()
    if action == "init":
        fresh = Ed25519PrivateKey.generate()
        with open("seed", "xb", opener=lambda p, f: os.open(p, f, 0o600)) as f:
            f.write(fresh.private_bytes_raw())
        with sqlite3.connect("state") as state:
            state.executescript("""
                CREATE TABLE pending(scope,id,op,deadline,PRIMARY KEY(scope,id));
                CREATE TABLE seen(scope,id,wire,reply,PRIMARY KEY(scope,id));
                CREATE TABLE clock(last INTEGER);
                INSERT INTO clock VALUES(0);
            """)
        return dict(key=encode(fresh.public_key().public_bytes_raw()))
    global key, me, peer, scope, db, header
    key = Ed25519PrivateKey.from_private_bytes(Path("seed").read_bytes())
    me, peer = encode(key.public_key().public_bytes_raw()), cfg["peer"]
    check(me != peer)
    scope = compact([mode, me, peer, realm])
    header = (dict(alg="Ed25519", typ="stillchord-fs0+jwt") if mode == "jwt"
              else dict(typ="application/didcomm-signed+json", alg="EdDSA"))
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
action, mode = cfg["action"], cfg["mode"]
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
