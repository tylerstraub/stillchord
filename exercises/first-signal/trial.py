"""Local HTTPS carrier and test driver. No shared packet codec or admission store."""
from base64 import urlsafe_b64decode, urlsafe_b64encode
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from ipaddress import ip_address
import json
from pathlib import Path
import ssl
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

HERE = Path(__file__).resolve().parent
HOST = "127.0.0.1"
NOW = 1800000000
MEDIA = {"did": "application/didcomm-signed+json", "jwt": "application/jwt", "a2a": "application/a2a+json"}
CARD = "/.well-known/agent-card.json"


def require(ok, detail):
    if not ok:
        raise AssertionError(detail)


class Peer:
    def __init__(self, root, name, command):
        self.path = root / name
        self.path.mkdir()
        self.command = command
        self.key = self.call("init")["key"]

    def call(self, action, **args):
        config = dict(mode="did", realm="example.test", now=NOW, peer=getattr(self, "remote", None))
        config.update(args, action=action)
        out = subprocess.run(self.command, cwd=self.path, input=json.dumps(config), text=True,
                             stdout=subprocess.PIPE, timeout=10, check=True)
        return json.loads(out.stdout)


def contexts(root):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "Trial 01")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(minutes=1))
            .not_valid_after(now + timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip_address(HOST))]), critical=False)
            .sign(key, hashes.SHA256()))
    path = root / "tls.pem"
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()) + cert.public_bytes(serialization.Encoding.PEM))
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(path)
    path.unlink()
    client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    client.load_verify_locations(cadata=cert.public_bytes(serialization.Encoding.PEM).decode())
    return server, client


@contextmanager
def carrier(responder, contexts):
    server, client = contexts
    paths = {"/did": "did", "/jwt": "jwt", "/message:send": "a2a"}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self, result, media):
            data = result["wire"].encode()
            self.send_response(200)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path != CARD:
                return self.send_error(404)
            self.respond(responder.call("card", mode="a2a", url=url), "application/json")

        def do_POST(self):
            mode = paths.get(self.path)
            length = int(self.headers.get("Content-Length", "-1"))
            if (not mode or not 0 < length <= 4096 or self.headers["Content-Type"] != MEDIA[mode]
                    or (mode == "a2a" and self.headers["A2A-Version"] != "1.0")):
                return self.send_error(400)
            result = responder.call("answer", mode=mode, wire=self.rfile.read(length).decode())
            if "error" in result:
                return self.send_error(400)
            self.respond(result, MEDIA[mode])

    with HTTPServer((HOST, 0), Handler) as http:
        port = http.server_port
        url = f"https://{HOST}:{port}"
        http.socket = server.wrap_socket(http.socket, server_side=True)
        thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()

        def transfer(mode, wire=None):
            conn = HTTPSConnection(HOST, port, context=client, timeout=15)
            try:
                if wire is None:
                    conn.request("GET", CARD)
                else:
                    path = next(path for path, value in paths.items() if value == mode)
                    headers = {"Content-Type": MEDIA[mode], "Accept": MEDIA[mode]}
                    if mode == "a2a":
                        headers["A2A-Version"] = "1.0"
                    conn.request("POST", path, wire.encode(), headers)
                response = conn.getresponse()
                expected = MEDIA[mode] if wire is not None else "application/json"
                require(response.status == 200 and response.getheader("Content-Type") == expected, response.status)
                return response.read().decode()
            finally:
                conn.close()

        try:
            yield transfer, url
        finally:
            http.shutdown()
            thread.join()


def tamper(mode, wire):
    def flip(s):
        return ("A" if s[0] != "A" else "B") + s[1:]
    if mode == "jwt":
        prefix, sig = wire.rsplit(".", 1)
        return prefix + "." + flip(sig)
    obj = json.loads(wire)
    item = obj["signatures"][0]
    item["signature"] = flip(item["signature"])
    return json.dumps(obj, separators=(",", ":"))


def edit_echo(mode, wire):
    def edit(data):
        raw = urlsafe_b64decode(data + "==")
        require(b'"hello"' in raw, "missing echo text")
        return urlsafe_b64encode(raw.replace(b'"hello"', b'"other"')).decode().rstrip("=")
    if mode == "jwt":
        head, data, sig = wire.split(".")
        return ".".join([head, edit(data), sig])
    packet = json.loads(wire)
    packet["payload"] = edit(packet["payload"])
    return json.dumps(packet, separators=(",", ":"))


def signed(a, b, third, mode, transfer):
    def ask(**kw):
        return a.call("issue", mode=mode, **kw)

    def answer(packet, **kw):
        return b.call("answer", mode=mode, wire=packet, **kw)

    def accept(packet, expected=None, **kw):
        return a.call("accept", mode=mode, wire=packet, expected=expected or q["id"], **kw)

    rejected = []

    def reject(result, *reasons):
        require(result.get("error") in reasons, (reasons, result.get("error"), result.get("status")))
        rejected.append(result["error"])

    sizes = []
    q = ask()
    wire = q["wire"]
    # Lose a response before the caller commits it. Both peers restart for every invocation.
    reply = transfer(mode, wire)
    sizes.append([len(wire), len(reply)])
    require(transfer(mode, wire) == reply, "changed reply")
    require(answer(wire)["status"] == "retry", "re-dispatched")
    reject(accept(tamper(mode, reply)), "signature")
    reject(accept(reply, now=NOW + 60), "time")
    reject(accept(reply, peer=third.key), "peer", "signature")
    reject(accept(reply, realm="example.next"), "binding")
    result = accept(reply)
    require(result["status"] == "accepted" and result["body"] == ["example.echo"], result["status"])
    require(accept(reply)["status"] == "retry", "second admission")
    reject(answer(tamper(mode, wire)), "signature")
    reject(answer(wire, now=NOW - 1), "time")
    reject(answer(wire, now=NOW + 60), "time")
    reject(answer(wire, realm="example.next"), "binding")
    reject(answer(wire, peer=third.key), "peer", "signature")
    reject(answer(ask(target=third.key, fault=True)["wire"]), "binding")
    reject(answer(ask(id=q["id"], op="example.echo", fault=True)["wire"]), "conflict")
    reject(answer(ask(op="example.unknown", fault=True)["wire"]), "unsupported")
    reject(answer(ask(duplicate=True, fault=True)["wire"]), "format")
    reject(answer(ask(exp=NOW + 301, fault=True)["wire"]), "time")
    reject(answer("A" * 4097), "format")
    reject(accept(answer(ask()["wire"], ref=q["id"])["wire"]), "pending")
    # A valid peer signature cannot extend the deadline held by the caller.
    short = ask(exp=NOW + 5)
    longer = ask(exp=NOW + 6, id=short["id"], fault=True)
    reject(accept(answer(longer["wire"])["wire"], short["id"]), "pending")
    first, second = ask(), ask()
    full = answer(first["wire"])["wire"]
    none = answer(second["wire"], empty=True)["wire"]
    reject(accept(none, first["id"]), "correlation")
    require(accept(full, first["id"])["body"] == ["example.echo"], "first response")
    require(accept(none, second["id"])["body"] == [], "second response")
    echo_q = ask(op="example.echo")
    echo = echo_q["wire"]
    out = transfer(mode, echo)
    sizes.append([len(echo), len(out)])
    reject(accept(edit_echo(mode, out), echo_q["id"]), "signature")
    require(accept(out, echo_q["id"])["body"] == "hello", "echo")
    expected_sizes = [[938, 993], [845, 885]] if mode == "did" else [[438, 502], [451, 499]]
    require(sizes == expected_sizes, sizes)
    require(len(rejected) == 19, rejected)
    return dict(discovery=sizes[0], echo=sizes[1], rejections=len(rejected))


def unsigned(a, transfer, url):
    card = transfer("a2a")
    packet = a.call("issue", mode="a2a", url=url, card=card)["wire"]
    reply = transfer("a2a", packet)

    def read(wire):
        return a.call("accept", mode="a2a", wire=wire)["body"]

    require(read(reply) == "hello", "direct message")
    # Deliberately measure absent properties after HTTPS termination.
    require(read(reply.replace("hello", "changed")) == "changed", "unexpected content check")
    require(transfer("a2a", packet) != reply, "unexpected response reuse")
    return dict(card=len(card), echo=[len(packet), len(reply)], detached_edit_accepted=True, retry_new_reply=True)


def reroute(a, b, tls):
    # The harness supplies the new trusted route. No directory or redirect.
    with carrier(b, tls) as (old, old_url):
        q = a.call("issue", mode="did")
        lost = old("did", q["wire"])
    try:
        old("did", q["wire"])
    except ConnectionRefusedError:
        pass
    else:
        raise AssertionError("old route still active")
    with carrier(b, tls) as (new, url):
        require(old_url != url, "same port")
        recovered = new("did", q["wire"])
        require(recovered == lost, "different reply on replacement route")
        result = a.call("accept", mode="did", expected=q["id"], wire=recovered)
        require(result["status"] == "accepted", "lost pending request")
    print(a.path.name, "->", b.path.name, "did route outage and recovery passed")


def interruption(caller, desk, tick):
    from concurrent.futures import ThreadPoolExecutor
    q = caller.call("issue", now=tick)
    try:
        desk.call("answer", wire=q["wire"], now=tick, crashBeforeCommit=True)
    except subprocess.CalledProcessError as exc:
        require(exc.returncode == 77, "wrong crash")
    else:
        raise AssertionError("crash hook missed")
    with ThreadPoolExecutor(max_workers=3) as pool:
        outcomes = list(pool.map(lambda _: desk.call("answer", wire=q["wire"], now=tick), range(3)))
    require(sorted(r["status"] for r in outcomes) == ["accepted", "retry", "retry"], "retry race")
    require(len({r["wire"] for r in outcomes}) == 1, "multiple answers")
    require(desk.call("answer", wire=q["wire"], now=tick + 1)["status"] == "retry", "late retry")
    require(desk.call("answer", wire=q["wire"], now=tick).get("error") == "time", "clock rollback")
    (desk.path / "state").rename(desk.path / "removed")
    require(desk.call("answer", wire=q["wire"], now=tick).get("error") == "missing-state", "lost state")
    (desk.path / "removed").rename(desk.path / "state")
    require(desk.call("answer", wire=q["wire"], now=tick + 2)["status"] == "retry", "restore")
    print(desk.path.name, "crash, concurrent retries, clock rollback and lost state passed")


def main():
    external = sys.argv[1:] == ["--external"]
    require(external or not sys.argv[1:], "expected --external or no options")
    with TemporaryDirectory(prefix="first-signal-") as tmp:
        root = Path(tmp)
        tls = contexts(root)
        node = Peer(root, "node", ["node", "--disable-warning=ExperimentalWarning", str(HERE / "peer.mjs")] + sys.argv[1:])
        python = Peer(root, "python", [sys.executable, str(HERE / "peer.py")])
        third = Peer(root, "other", python.command)
        node.remote, python.remote = python.key, node.key
        for a, b in [(python, node), (node, python)]:
            with carrier(b, tls) as (transfer, url):
                for mode in (["did"] if external else ["did", "jwt"]):
                    print(a.path.name, "->", b.path.name, mode, signed(a, b, third, mode, transfer), flush=True)
                if not external:
                    print(a.path.name, "->", b.path.name, "a2a", unsigned(a, transfer, url), flush=True)
            reroute(a, b, tls)
        interruption(python, node, NOW + 2)
        interruption(node, python, NOW + 5)


if __name__ == "__main__":
    main()
