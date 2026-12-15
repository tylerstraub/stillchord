"""Python binding tests. Run with python3 tests/python_sdk.py."""

import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import ssl
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import stillchord as sc


def write(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")
    path.chmod(0o600)


class ClientTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.home.chmod(0o700)
        self.id = str(uuid4())
        self.path = self.pair(self.id)
        env = patch.dict(os.environ, STILLCHORD_HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("STILLCHORD_CHARACTER", None)
        self.client = sc.Radio(consumer="planner")

    def pair(self, character, gateway="wss://fictional.invalid"):
        path = self.home / hashlib.sha256(f"{gateway}|{character}".encode()).hexdigest()
        path.mkdir(mode=0o700)
        write(path / "paired.json", {"origin": gateway, "id": character, "name": "Mira"})
        return path

    def assert_code(self, code, fn, *args, **kwargs):
        with self.assertRaises(sc.RadioError) as caught:
            fn(*args, **kwargs)
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def test_binding(self):
        self.assertEqual(sc.Radio("mIRA").character, self.id)
        other = str(uuid4())
        self.pair(other)
        self.assert_code("ambiguous_selection", sc.Radio)
        self.assert_code("ambiguous_selection", sc.Radio, "Mira")
        self.assert_code("invalid_arguments", sc.Radio, " ")
        self.assert_code("invalid_arguments", sc.Radio, consumer="")
        self.assert_code("private_path", sc.Radio, home="relative")
        with patch.dict(os.environ, STILLCHORD_CHARACTER=other):
            self.assertEqual(sc.Radio().character, other)
            self.assertEqual(sc.Radio(self.id).character, self.id)
            self.assertEqual(self.client.character, self.id)
        self.pair(self.id, "wss://another.invalid")
        self.assert_code("ambiguous_selection", sc.Radio, self.id)

    def test_discovery(self):
        self.assert_code("not_running", self.client.status)
        local = self.path / "local.json"
        info = dict(id=self.id, v=1, port=2000, key=secrets.token_urlsafe(32),
                    generation=secrets.token_urlsafe(16))
        for update in ({"v": 2}, {"id": str(uuid4())}, {"port": True}, {"key": ""}):
            write(local, {**info, **update})
            self.assert_code("unavailable", self.client.status)
        write(local, info)
        with patch.object(ssl, "HAS_PSK", False, create=True):
            self.assert_code("unavailable", self.client.status)
        write(self.path / "paired.json", {"id": str(uuid4()), "name": "X", "origin": "a"})
        self.assert_code("invalid_binding", sc.Radio)

    @unittest.skipIf(os.name == "nt", "POSIX modes and links")
    def test_owner_only(self):
        file = self.path / "paired.json"
        file.chmod(0o644)
        self.assert_code("private_path", sc.Radio)
        file.chmod(0o600)
        (self.path / "local.json").symlink_to(file)
        self.assert_code("private_path", self.client.status)
        self.path.chmod(0o755)
        self.assert_code("private_path", sc.Radio)

    def test_pages(self):
        calls = []
        response = dict(ok=True, data={"items": [{"sender": "Mira", "truncated": ["text"]}]},
                        coverage={"state": "stale"}, page={"next": "continue", "stop": "bytes"})

        def exchange(op, args):
            calls.append((op, args))
            yield response

        with patch.object(self.client, "_exchange", exchange):
            page = self.client.inbox(hails=True, from_="Mira")
            self.assertEqual([row.sender for row in page], ["Mira"])
            self.assertEqual(page[0].truncated, ["text"])
            self.assertEqual(page.coverage.state, "stale")
            self.assertEqual(page.page.stop, "bytes")
            self.assertIs(page.response, response)
            self.assertEqual(calls, [("inbox", {"hails": True, "from": "Mira", "consumer": "planner"})])
            self.client.inbox(cursor=page.page.next)
            self.assertEqual(calls[-1], ("inbox", {"cursor": "continue", "consumer": "planner"}))
            self.client.hail("Survey", "Pilot", "Test")
            self.assertEqual(calls[-1], ("hail", {"channel": "Survey", "to": ["Pilot"], "text": "Test"}))
            self.client.ack("Survey", message="75", consumer="separate")
            self.assertEqual(calls[-1][1]["consumer"], "separate")
            self.client.message(cursor="next")
            self.assertEqual(calls[-1], ("message", {"cursor": "next", "consumer": "planner"}))
            response.update(data={"items": []}, page={"next": "more", "stop": "scan"})
            empty = self.client.history("Survey")
            self.assertEqual(list(empty), [])
            self.assertEqual(empty.page.next, "more")
            self.assertEqual(empty.page.stop, "scan")

    def test_errors(self):
        error = dict(ok=False, error={"code": "invalid_cursor", "message": "Expired."})

        def exchange(op, args):
            yield error

        with patch.object(self.client, "_exchange", exchange):
            self.assertIs(self.client.request("status"), error)
            self.assertIs(self.assert_code("invalid_cursor", self.client.status).response, error)
            self.assertIs(self.assert_code("invalid_cursor", next, self.client.events()).response, error)
        self.assert_code("invalid_arguments", self.client.broadcast, "Survey", "x" * 65536)
        self.assert_code("invalid_arguments", self.client.request, "events")

    def test_protocol(self):
        for data in (
            b'{"v":1,"v":1}\n',
            b'{"v":1,"request_id":"wrong","character":"me","ok":true,"data":{}}\n',
            b'{"v":1,"request_id":"q","character":"wrong","ok":true,"data":{}}\n',
            b'{"v":1,"type":"snapshot","character":"wrong"}\n',
            b'{"v":1,"type":"snapshot","character":"me","n":NaN}\n',
            b" " * 32769 + b"\n",
        ):
            self.assert_code("invalid_json", sc._line, io.BytesIO(data), "q", "me", "events")
        with self.assertRaises(EOFError):
            sc._line(io.BytesIO(b'{"v":1'), "q", "me", "status")


if __name__ == "__main__":
    unittest.main()
