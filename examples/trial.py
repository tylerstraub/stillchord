"""Local HTTPS carrier and test driver. No shared packet codec or admission store."""
import argparse
import random
import re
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
MEDIA = "application/didcomm-signed+json"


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
        config = dict(realm="example.test", now=NOW, peer=getattr(self, "remote", None))
        config.update(args, action=action)
        out = subprocess.run(self.command, cwd=self.path, input=json.dumps(config), text=True,
                             stdout=subprocess.PIPE, timeout=10, check=True)
        return json.loads(out.stdout)


def contexts(root):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "First Signal loopback")])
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

    class Handler(BaseHTTPRequestHandler):
        timeout = 5

        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != "/discover" or self.headers.get_all("Accept") != [MEDIA]:
                return self.send_error(400)
            try:
                wire = read_wire(self.headers, self.rfile)
            except ValueError:
                return self.send_error(400)
            result = responder.call("answer", wire=wire)
            if "error" in result:
                return self.send_error(400)
            data = result["wire"].encode()
            self.send_response(200)
            self.send_header("Content-Type", MEDIA)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with HTTPServer((HOST, 0), Handler) as http:
        http.socket = server.wrap_socket(http.socket, server_side=True)
        thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
        thread.start()

        def transfer(wire, *, path="/discover", media=MEDIA, accept=MEDIA, status=200):
            conn = HTTPSConnection(HOST, http.server_port, context=client, timeout=15)
            try:
                conn.request("POST", path, wire, {"Content-Type": media, "Accept": accept})
                response = conn.getresponse()
                require(response.status == status, response.status)
                if status == 200:
                    return read_wire(response.headers, response)
            finally:
                conn.close()

        try:
            yield transfer
        finally:
            http.shutdown()
            thread.join()


def read_wire(headers, stream):
    lengths = headers.get_all("Content-Length", [])
    if (headers.get_all("Content-Type") != [MEDIA] or "Transfer-Encoding" in headers
            or "Content-Encoding" in headers or len(lengths) != 1
            or not re.fullmatch("[1-9][0-9]{0,3}", lengths[0]) or int(lengths[0]) > 4096):
        raise ValueError("invalid framing")
    length = int(lengths[0])
    data = stream.read(length)
    if len(data) != length:
        raise ValueError("short body")
    return data.decode("utf-8")


def scenario(caller, desk, tls, stress):
    q = caller.call("issue")
    wire = q["wire"].encode()
    with carrier(desk, tls) as transfer:
        if stress:
            for invalid in [b"", b" "*4097, bytes([255]), b"{}", wire[:-1]]:
                transfer(invalid, status=400)
            transfer(wire, path="/other", status=400)
            transfer(wire, accept="*/*", status=400)
            transfer(wire, media="text/plain", status=400)
        reply = transfer(wire)
        if stress:
            require(transfer(wire) == reply, "lost reply changed on retry")
            require(desk.call("answer", wire=q["wire"]+" ").get("error") == "conflict", "changed bytes")
    def accept(packet, **opts):
        return caller.call("accept", expected=q["id"], wire=packet, **opts)
    if stress:
        other = caller.call("issue")
        second = desk.call("answer", wire=other["wire"], empty=True)["wire"]
        require("error" in accept(second), "crossed pending requests")
        require("error" in accept(reply, now=NOW+60), "expired")
        require("error" in accept(reply, realm="next"), "wrong contact")
        require("error" in accept(reply[:-1]), "truncated")
        require(caller.call("accept", expected=other["id"], wire=second)["protocols"] == [], "empty response")
    result = accept(reply)
    require(result.get("protocols") == ["https://example.invalid/echo/1.0"], result)
    print(caller.path.name, "→", desk.path.name, "verified", result["protocols"][0], flush=True)
    if stress:
        require("error" in accept(reply), "second admission")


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
    def receive(crash=False):
        return caller.call("accept", wire=outcomes[0]["wire"], expected=q["id"],
                           now=tick+2, crashBeforeCommit=crash)

    try:
        receive(True)
    except subprocess.CalledProcessError as exc:
        require(exc.returncode == 77, "wrong caller crash")
    else:
        raise AssertionError("caller crash hook missed")
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: receive(), range(3)))
    require(sum(r.get("status") == "accepted" for r in results) == 1, "caller admitted twice")
    require(sum(r.get("error") == "pending" for r in results) == 2, "caller lost pending request")
    print(desk.path.name, "both crash points, retry races, clock rollback and lost state passed")


def shuffle(caller, desk, seed):
    """Compare a shuffled stream to an independent set of outstanding IDs."""
    rng = random.Random(seed)
    pending = {}
    events = []
    questions = [caller.call("issue") for _ in range(6)]
    for index, q in enumerate(questions):
        result = desk.call("answer", wire=q["wire"], empty=index % 2 == 0)
        pending[q["id"]] = [] if index % 2 == 0 else ["https://example.invalid/echo/1.0"]
        events.extend([(index, index, result["wire"])] * 2)
        events.append((index, (index+1) % len(questions), result["wire"]))
        events.append((index, index, result["wire"][:-1]))
    rng.shuffle(events)
    for step, (source, target, wire) in enumerate(events):
        ident = questions[target]["id"]
        response = caller.call("accept", wire=wire, expected=ident)
        if source == target and wire.endswith("}") and ident in pending:
            ok = response.get("status") == "accepted" and response.get("protocols") == pending.pop(ident)
        else:
            ok = "error" in response
        require(ok, (seed, step, caller.path.name, source, target))
    require(not pending, (seed, "unanswered"))
    print(caller.path.name, "seed", seed, "admitted each of six replies once across", len(events), "deliveries")


def framing():
    from email.message import Message
    from io import BytesIO
    for changes in ({"Content-Length": "2"}, {"Content-Type": MEDIA},
                    {"Transfer-Encoding": "chunked"}, {"Content-Encoding": "gzip"}, {}):
        headers = Message()
        headers["Content-Type"] = MEDIA
        headers["Content-Length"] = "2"
        for name, value in changes.items():
            headers[name] = value
        try:
            read_wire(headers, BytesIO(b"{}" if changes else b"{"))
        except ValueError:
            continue
        raise AssertionError(("accepted invalid HTTP framing", changes))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--stress", action="store_true")
    parser.add_argument("--seed", type=int, default=8)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="first-signal-") as tmp:
        root = Path(tmp)
        tls = contexts(root)
        node = Peer(root, "node", ["node", "--disable-warning=ExperimentalWarning", str(HERE / "peer.mjs")])
        python = Peer(root, "python", [sys.executable, str(HERE / "peer.py")])
        node.remote, python.remote = python.key, node.key
        for a, b in [(python, node), (node, python)]:
            scenario(a, b, tls, args.stress)
            if args.stress:
                shuffle(a, b, args.seed)
        if args.stress:
            framing()
            interruption(python, node, NOW + 2)
            interruption(node, python, NOW + 5)


if __name__ == "__main__":
    main()
