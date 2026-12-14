"""Stateless reference receiver for one First Signal draft packet."""
from base64 import urlsafe_b64decode, urlsafe_b64encode
import json
import re
import sys

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey


def require(ok):
    if not ok:
        raise ValueError("invalid packet")


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj


def unsigned(token):
    require(token.isdecimal())
    return int(token)


def parse(text):
    return json.loads(text, object_pairs_hook=unique, parse_int=unsigned)


def decode(text, length=None):
    raw = urlsafe_b64decode(text + "=" * (-len(text) % 4))
    require(urlsafe_b64encode(raw).decode().rstrip("=") == text)
    require(length is None or len(raw) == length)
    return raw


def verify(c):
    require(len(c["wire"].encode()) <= 4096)
    env = parse(c["wire"])
    require(set(env) == {"payload", "signatures"} and type(env["signatures"]) is list)
    item, = env["signatures"]
    require(set(item) == {"protected", "header", "signature"})
    sender = decode(c["sender"], 32)
    recipient = decode(c["recipient"], 32)
    require(sender != recipient)
    src, dst = ("did:example:" + key.hex() for key in (sender, recipient))
    require(item["header"] == {"kid": src + "#key-1"})
    h, p = item["protected"], env["payload"]
    require(parse(decode(h).decode()) == {"typ": "application/didcomm-signed+json", "alg": "EdDSA"})
    Ed25519PublicKey.from_public_bytes(sender).verify(decode(item["signature"], 64), (h + "." + p).encode())
    msg = parse(decode(p).decode())
    decode(msg["id"], 16)
    start, now, end = msg["created_time"], c["now"], msg["expires_time"]
    require(all(type(x) is int and 0 <= x < 2**53 for x in (start, now, end)))
    require(start <= now < end <= start + 300)
    require(re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", c["realm"]))
    expected = {"id": msg["id"], "from": src, "to": [dst], "realm": c["realm"],
                "type": "https://didcomm.org/discover-features/2.0/" + c["kind"],
                "typ": "application/didcomm-plain+json", "created_time": start, "expires_time": end}
    result = []
    if c["kind"] == "queries":
        require("expected" not in c)
        expected["body"] = {"queries": [{"feature-type": "protocol", "match": "https://example.invalid/*"}]}
    else:
        require(c["kind"] == "disclose" and type(c["deadline"]) is int and end <= c["deadline"] < 2**53)
        decode(c["expected"], 16)
        require(msg["id"] != c["expected"])
        expected["thid"] = c["expected"]
        if msg["body"]["disclosures"]:
            result.append("https://example.invalid/echo/1.0")
        expected["body"] = {"disclosures": [{"feature-type": "protocol", "id": uri} for uri in result]}
    require(msg == expected)
    return result


if __name__ == "__main__":
    try:
        print(json.dumps(dict(accepted=True, protocols=verify(json.load(sys.stdin)))))
    except (InvalidSignature, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        print('{"accepted":false}')
