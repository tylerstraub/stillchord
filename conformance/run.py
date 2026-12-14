"""One process per case, no imports from either reference receiver."""
from base64 import urlsafe_b64encode, urlsafe_b64decode
from pathlib import Path
import json
import secrets
import subprocess
import sys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

HERE = Path(__file__).resolve().parent
V = json.loads((HERE / "vectors.json").read_text())
ECHO = ["https://example.invalid/echo/1.0"]


def enc(raw):
    return urlsafe_b64encode(raw).decode().rstrip("=")


def dump(obj):
    return json.dumps(obj, separators=(",", ":"))


def body(wire):
    return json.loads(urlsafe_b64decode(json.loads(wire)["payload"] + "=="))


def cases():
    q = body(V["request"])
    common = dict(sender=V["caller"], recipient=V["operator"], realm=V["realm"], now=V["now"])
    request = dict(common, wire=V["request"], kind="queries")
    reply = dict(common, sender=V["operator"], recipient=V["caller"], wire=V["full"], kind="disclose",
                 expected=q["id"], deadline=q["expires_time"])
    yield "query", request, []
    yield "full", reply, ECHO
    yield "empty", dict(reply, wire=V["empty"]), []
    yield "last second", dict(reply, now=q["expires_time"] - 1), ECHO
    for label, change in [
            ("expiry", dict(now=q["expires_time"])), ("future", dict(now=q["created_time"] - 1)),
            ("realm", dict(realm="elsewhere")), ("wrong pending", dict(expected=enc(secrets.token_bytes(16)))),
            ("late deadline", dict(deadline=q["expires_time"] - 1)), ("direction", dict(kind="queries")),
            ("plaintext", dict(wire=dump(body(V["full"])))), ("oversize", dict(wire=V["full"].ljust(4097))),
            ("truncated", dict(wire=V["full"][:-1])), ("recipient", dict(recipient=enc(secrets.token_bytes(32)))),
            ("sender", dict(sender=enc(secrets.token_bytes(32))))]:
        yield label, dict(reply, **change), None

    for change in ("duplicate signature", "bad signature", "key substitution", "padding"):
        packet = json.loads(V["full"])
        sig = packet["signatures"][0]
        if change == "bad signature":
            sig["signature"] = enc(bytes(64))
        elif change == "duplicate signature":
            packet["signatures"].append(sig)
        elif change == "key substitution":
            sig["header"]["kid"] += "-2"
        else:
            sig["signature"] += "="
        yield change, dict(reply, wire=dump(packet)), None

    # Fresh valid signatures isolate message policy from cryptographic rejection.
    key = Ed25519PrivateKey.generate()
    public = key.public_key().public_bytes_raw()
    src = "did:example:" + public.hex()
    msg = dict(body(V["full"]), id=enc(secrets.token_bytes(16)), **{"from": src})

    def signed(raw, alg="EdDSA", reverse=False):
        fields = dict(alg=alg, typ="application/didcomm-signed+json")
        h = enc(dump(dict(reversed(fields.items())) if reverse else fields).encode())
        p = enc(raw.encode())
        signature = enc(key.sign((h + "." + p).encode()))
        part = {"protected": h, "header": {"kid": src + "#key-1"}, "signature": signature}
        return dict(reply, sender=enc(public), wire=dump(dict(payload=p, signatures=[part])))

    for alias in [".0", "e0", ".00000000000001"]:
        yield "timestamp " + alias, signed(dump(msg).replace(
            '"created_time":' + str(msg["created_time"]), '"created_time":' + str(msg["created_time"]) + alias)), None
    yield "invalid deadline", dict(reply, deadline=str(reply["deadline"])), None
    yield "unexpected correlation", dict(request, expected=q["id"]), None
    yield "4096 bytes", dict(reply, wire=reply["wire"].ljust(4096)), ECHO
    yield "duplicate outer", dict(reply, wire='{"payload":"x",' + reply["wire"][1:]), None
    yield "zero duration", signed(dump(dict(msg, expires_time=msg["created_time"]))), None
    yield "new key", signed(dump(msg)), ECHO
    yield "same keys", dict(signed(dump(dict(msg, to=[src]))), recipient=enc(public)), None
    # The signed ordering of protected header members can vary.
    reordered = signed(dump(msg), reverse=True)
    yield "header order", reordered, ECHO
    yield "algorithm", signed(dump(msg), "none"), None
    yield "duplicate name", signed('{"re\\u0061lm":"other",' + dump(msg)[1:]), None
    yield "nested duplicate", signed(dump(msg).replace('"disclosures":', '"disclosures":[],"disclosures":')), None
    for label, change in [
            ("sender mismatch", {"from": q["from"]}), ("reused ID", dict(id=q["id"])),
            ("extra field", dict(extra=True)), ("audience", dict(to=[src])),
            ("multi audience", dict(to=[*msg["to"], src])), ("type", dict(type=q["type"])),
            ("long lifetime", dict(created_time=q["created_time"] - 241)),
            ("small ID", dict(id="eA")), ("unknown body", dict(body={"other": []})),
            ("wrong feature", dict(body={"disclosures": [{"feature-type": "protocol", "id": "unknown"}]}))]:
        yield label, signed(dump(dict(msg, **change))), None


def main():
    command = sys.argv[1:] or [sys.executable, str(HERE.parent / "src/reader.py")]
    failures = []
    for count, (label, data, protocols) in enumerate(cases(), 1):
        expected = {"accepted": False} if protocols is None else {"accepted": True, "protocols": protocols}
        try:
            raw = subprocess.check_output(command, input=dump(data).encode(), timeout=10)
            result = json.loads(raw)
            if result != expected or type(result["accepted"]) is not bool:
                failures.append(label)
        except (subprocess.SubprocessError, ValueError, OSError) as exc:
            failures.append(f"{label} ({type(exc).__name__})")
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))
    print(f"First Signal codec passed {count} cases")


if __name__ == "__main__":
    main()
