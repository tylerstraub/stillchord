"""Control plane for disposable endpoints. No application DB or founder proxy."""
from base64 import urlsafe_b64decode
from contextlib import contextmanager, ExitStack
from hashlib import sha256
from http.client import HTTPSConnection
from http.server import HTTPServer, BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import ssl
import signal
import subprocess
import sys

HERE = Path(__file__).resolve().parent
PEERS = HERE.parent / "first-signal"
sys.path.insert(0, str(PEERS))
from trial import Peer, HOST, MEDIA, NOW, require

TYPE = MEDIA["did"]


def lookup(ref):
    try:
        result = subprocess.run(["node", HERE / "resolve.mjs", *ref], timeout=4, capture_output=True)
    except subprocess.TimeoutExpired as error:
        raise ConnectionError("authority timeout") from error
    if result.returncode:
        raise ConnectionError("unconfirmed authority")
    return json.loads(result.stdout)


def serve(role, port):
    class Endpoint(BaseHTTPRequestHandler):
        def handle(self):
            try:
                super().handle()
            except BrokenPipeError:
                # A client that rejects the TLS pin closes before making a request.
                if hasattr(self, "command"):
                    raise

        def log_message(self, *args):
            pass

        def do_GET(self):
            if role != "index":
                return self.send_error(404)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(Path("listing").read_bytes())

        def do_POST(self):
            if self.path != "/did" or role == "index":
                return self.send_error(404)
            n = int(self.headers.get("Content-Length", "-1"))
            if self.headers.get("Content-Type") != TYPE or not 0 < n <= 4096:
                return self.send_error(400)
            try:
                active = lookup(json.loads(Path("ref").read_text()))
                if (active["key"], active["port"], active["pin"]) != (local, http.server_port, pin):
                    return self.send_error(409)
                wire = self.rfile.read(n).decode()
                # A claimed public caller key is a candidate only. The peer verifies the JWS.
                payload = json.loads(urlsafe_b64decode(json.loads(wire)["payload"] + "=="))
                key = bytes.fromhex(payload["from"].removeprefix("did:example:"))
                from base64 import urlsafe_b64encode
                cfg = dict(action="answer", mode="did", wire=wire, realm=active["realm"],
                           now=NOW, peer=urlsafe_b64encode(key).decode().rstrip("="))
                raw = subprocess.check_output([sys.executable, PEERS / "peer.py"],
                                              input=json.dumps(cfg).encode(), timeout=5)
                answer = json.loads(raw)
                if "error" in answer:
                    return self.send_error(400)
            except (KeyError, TypeError, AttributeError, ValueError):
                return self.send_error(400)
            except (OSError, subprocess.SubprocessError):
                return self.send_error(503)
            self.send_response(200)
            self.send_header("Content-Type", TYPE)
            self.end_headers()
            self.wfile.write(answer["wire"].encode())

    # Each process owns its own TLS identity. Reuse that identity on restart.
    from cryptography import x509
    from cryptography.hazmat.primitives import serialization
    pem = Path("host.pem")
    if not pem.exists():
        from datetime import datetime, timezone, timedelta
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives import hashes
        key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, role)])
        now = datetime.now(timezone.utc)
        cert = (x509.CertificateBuilder().issuer_name(name).subject_name(name).public_key(key.public_key())
                .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(minutes=1))
                .not_valid_after(now + timedelta(hours=1)).sign(key, hashes.SHA256()))
        pem.write_bytes(cert.public_bytes(serialization.Encoding.PEM) + key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(pem)
    pin = sha256(x509.load_pem_x509_certificate(pem.read_bytes()).public_bytes(serialization.Encoding.DER)).hexdigest()
    local = Path("public").read_text() if role != "index" else None
    with HTTPServer((HOST, port), Endpoint) as http:
        http.socket = tls.wrap_socket(http.socket, server_side=True)
        print(json.dumps(dict(port=http.server_port, pin=pin, key=local)), flush=True)
        http.serve_forever()


@contextmanager
def endpoint(path, port=0):
    with subprocess.Popen([sys.executable, __file__, "serve", path.name, str(port)], cwd=path,
                          stdout=subprocess.PIPE, text=True, env={"PATH": "/usr/bin:/bin", "HOME": "/nonexistent"}) as proc:
        try:
            yield json.loads(proc.stdout.readline())
        finally:
            proc.terminate()
            proc.wait(timeout=5)


def send(contact, wire=None):
    # Trust the exact certificate digest from the pinned object. Never follow a redirect.
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    tls.check_hostname = False
    tls.verify_mode = ssl.CERT_NONE
    conn = HTTPSConnection(HOST, contact["port"], context=tls, timeout=10)
    try:
        conn.connect()
        if sha256(conn.sock.getpeercert(binary_form=True)).hexdigest() != contact["pin"]:
            raise ConnectionError("route certificate changed")
        if wire is None:
            conn.request("GET", "/")
        else:
            conn.request("POST", "/did", wire.encode(), {"Content-Type": TYPE, "Accept": TYPE})
        res = conn.getresponse()
        if res.status != 200 or (wire and res.getheader("Content-Type") != TYPE):
            raise ConnectionError("no verified reply")
        data = res.read(4097)
        require(0 < len(data) <= 4096, "length")
        return data.decode()
    finally:
        conn.close()


def blocked(fn):
    try:
        fn()
    except (ConnectionError, TimeoutError):
        return
    raise AssertionError("operation did not stop")


def main(chain, pkg, first, second, node_pid):
    root = Path.cwd()
    require(os.getppid() == 1 and root.name.startswith("stillchord-chain."), "isolated launcher required")

    def cli(*args):
        return subprocess.check_output([os.environ["CLI"], "client", *args], timeout=30)

    def publish(fn, entry, *args):
        key = list(urlsafe_b64decode(entry["key"] + "="))
        pin = list(bytes.fromhex(entry["pin"]))
        return json.loads(cli("call", "--package", pkg, "--module", "contact", "--function", fn,
                              "--args", *args, json.dumps(key), str(entry["port"]), json.dumps(pin), "--json"))

    def refuse(entry, generation, target, code):
        try:
            publish("handover", entry, oid, str(generation), target)
        except subprocess.CalledProcessError as error:
            require(b"contact::" in error.output and f"code {code}".encode() in error.output,
                    "unexpected handover rejection")
            return
        raise AssertionError("invalid handover accepted")

    def visitor(name):
        return Peer(root, name, ["node", "--disable-warning=ExperimentalWarning", PEERS / "peer.mjs", "--external"])

    def issue(who):
        contact = lookup(ref)
        question = who.call("issue", realm=contact["realm"], peer=contact["key"])
        return contact, question

    def accept(who, contact, question, answer, now=NOW):
        current = lookup(ref)
        if current != contact:
            raise ConnectionError("handover during exchange")
        return who.call("accept", wire=answer, expected=question["id"], peer=current["key"],
                        realm=current["realm"], now=now)

    def exchange(who):
        c, q = issue(who)
        reply = send(c, q["wire"])
        result = accept(who, c, q, reply)
        require(result["status"] == "accepted" and result["body"] == ["example.echo"], "discovery")
        return c, q, reply

    paths = []
    for name in ("alpha", "bravo"):
        desk = Peer(root, name, [sys.executable, PEERS / "peer.py"])
        (desk.path / "public").write_text(desk.key)
        paths.append(desk.path)
    index = root / "index"
    index.mkdir()
    with ExitStack() as stack:
        a = stack.enter_context(endpoint(paths[0]))
        b = stack.enter_context(endpoint(paths[1]))
        receipt = publish("create", a)
        oid, = [item["objectId"] for item in receipt["objectChanges"] if item["type"] == "created"]
        ref = (chain, pkg, oid)
        for path in paths:
            (path / "ref").write_text(json.dumps(ref))
        initial = lookup(ref)
        require(initial["controller"] == first and initial["generation"] == "0", "initial contact")
        refuse(b, 1, second, 3)
        refuse(dict(b, port=0), 0, second, 1)
        refuse(dict(b, pin="00"), 0, second, 1)
        refuse(dict(b, key="AQI"), 0, second, 1)
        require(lookup(ref) == initial, "invalid input changed binding")
        blocked(lambda: lookup(("wrong", pkg, oid)))
        blocked(lambda: lookup((chain, "0x" + "0" * 64, oid)))
        blocked(lambda: send(dict(a, pin=b["pin"])))
        (index / "listing").write_text(json.dumps(dict(b, generation="999")))
        rider = visitor("rider")
        with endpoint(index) as listing:
            lead = json.loads(send(listing))
            require(lead["key"] != initial["key"] and exchange(rider)[0] == initial, "false listing")
        blocked(lambda: send(listing))
        exchange(rider)
        latecomer = visitor("fresh")
        exchange(latecomer)
        print("Index offline · existing and fresh visitors verified the pinned object")
        old, question = issue(rider)
        delayed = send(old, question["wire"])
        publish("handover", b, oid, "0", second)
        blocked(lambda: accept(rider, old, question, delayed))
        blocked(lambda: send(old, question["wire"]))
        refuse(a, 1, first, 2)
        print("Wrong controller, stale generation, malformed key, port and TLS pin refused")
        changed = exchange(latecomer)[0]
        require(changed["controller"] == second and changed["generation"] == "1", "second controller")
        cli("switch", "--address", second)
        publish("handover", a, oid, "1", first)
        restored = exchange(rider)[0]
        require(restored["controller"] == first and restored["key"] == old["key"] and
                restored["realm"] != old["realm"] and restored["generation"] == "2", "generation")
        blocked(lambda: accept(rider, old, question, delayed))
        blocked(lambda: send(restored, question["wire"]))
        print("A to B to A · old responses and prior-generation retries refused")
        c, q = issue(rider)
        lost = send(c, q["wire"])
        cli("switch", "--address", first)
        # The current controller may point at an unavailable successor.
        publish("handover", b, oid, "2", second)
    # No index and no messaging endpoints remain. The Sui node is independent.
    blocked(lambda: send(c, q["wire"]))
    blocked(lambda: send(b, q["wire"]))
    unreachable, challenge = issue(rider)
    blocked(lambda: send(unreachable, challenge["wire"]))
    blocked(lambda: accept(rider, c, q, lost))
    cli("switch", "--address", second)
    publish("handover", a, oid, "3", first)
    with endpoint(paths[0], a["port"]):
        c, q = issue(rider)
        lost = send(c, q["wire"])
        exp_c, exp_q = issue(latecomer)
        expired = send(exp_c, exp_q["wire"])
    # Pause only our own node in the disposable PID namespace.
    pid = int(node_pid)
    require(Path(f"/proc/{pid}/exe").resolve() == Path(os.environ["CLI"]).resolve(), "node identity")
    require(Path(f"/proc/{pid}/stat").read_text().split()[3] == "1", "launcher parent")
    os.kill(pid, signal.SIGSTOP)
    try:
        blocked(lambda: issue(rider))
        blocked(lambda: accept(rider, c, q, lost))
    finally:
        os.kill(pid, signal.SIGCONT)
    print("Authority unavailable · no issuance or consumption from cached evidence")
    with endpoint(paths[0], a["port"]) as restarted:
        require(restarted == a, "wrong restarted endpoint")
        replay = send(c, q["wire"])
        require(lost == replay, "response replaced")
        require(accept(rider, c, q, replay)["status"] == "accepted", "resume")
        require(accept(rider, c, q, replay)["status"] == "retry", "duplicate")
        require(accept(latecomer, exp_c, exp_q, expired, NOW + 60)["error"] == "time", "deadline")
        exchange(visitor("after"))
        print("Messaging outage · replay survived restart, exact expiry rejected, new visitor joined")


if __name__ == "__main__":
    if sys.argv[1] == "serve":
        serve(sys.argv[2], int(sys.argv[3]))
    else:
        main(*sys.argv[1:])
