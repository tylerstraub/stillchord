#!/usr/bin/env python3
"""Synchronous client for a running STILLCHORD radio (Python 3.13+, TLS-PSK).

Read one bounded page at a time. Check result.page.next and result.coverage.
Reading a message never acknowledges it. Use Radio.events() for live events.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import stat
import sys
from collections.abc import Generator, Sequence
from contextlib import closing
from typing import Any


_CIPHER = "ECDHE-PSK-CHACHA20-POLY1305"
_CONTRACT = json.loads(
    (Path(__file__).resolve().parent / "stillchord_contract" / "commands.json").read_text("utf-8")
)
_COMMANDS = _CONTRACT["commands"]
_WRITES = {op for op, spec in _COMMANDS.items() if spec["kind"] in {"publish", "checkpoint"}}


class RadioError(Exception):
    """A local failure, or a radio rejection with the original response."""

    def __init__(self, code: str, message: str, response: dict | None = None):
        self.code = code
        self.message = message
        self.response = response
        super().__init__(message)


class Record(dict):
    """Access a JSON field by name or by key."""

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError:
            raise AttributeError(name) from None


def _record(value):
    if isinstance(value, dict):
        return Record({k: _record(v) for k, v in value.items()})
    if isinstance(value, list):
        return [_record(v) for v in value]
    return value


def _check(response):
    if response.get("ok") is False:
        error = response["error"]
        raise RadioError(error["code"], error["message"], response)


class Result(Sequence[Record]):
    """One response. Iterate its rows, then explicitly request any continuation."""

    def __init__(self, response: dict):
        _check(response)
        self.response = response
        self.data = _record(response["data"])
        self.page = _record(response.get("page"))
        self.coverage = _record(response.get("coverage"))
        self.items = self.data.get("items", [])

    def __len__(self):
        return len(self.items)

    def __getitem__(self, index):
        return self.items[index]


def _root(home):
    if home is None:
        home = os.getenv("STILLCHORD_HOME")
    if not home:
        if os.name == "nt":
            base = os.getenv("LOCALAPPDATA")
            if not base:
                raise RadioError("private_path", "Set an absolute STILLCHORD_HOME.")
        elif sys.platform == "darwin":
            base = Path.home() / "Library" / "Application Support"
        else:
            base = os.getenv("XDG_STATE_HOME") or Path.home() / ".local" / "state"
        home = Path(base) / "stillchord-radio"
    path = Path(home)
    if not path.is_absolute():
        raise RadioError("private_path", "Use an absolute state path.")
    return path


def _private(entry, directory=False):
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    if (
        not kind(entry.st_mode)
        or getattr(entry, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        or (os.name != "nt" and (entry.st_uid != os.getuid() or entry.st_mode & 0o077))
    ):
        raise RadioError("private_path", "Use private, owner-only radio files.")


def _object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key")
    return result


def _invalid_number(_):
    raise ValueError("Nonfinite number")


def _decode(data):
    value = json.loads(
        data.decode("utf-8"), object_pairs_hook=_object, parse_constant=_invalid_number
    )
    if not isinstance(value, dict):
        raise ValueError("Expected an object")
    return value


def _read(path):
    _private(path.lstat())
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        _private(os.fstat(stream.fileno()))
        data = stream.read(65537)
    if len(data) > 65536:
        raise ValueError("Discovery record too large")
    return _decode(data)


def _select(home, character):
    if character is None:
        character = os.getenv("STILLCHORD_CHARACTER")
    if character is not None and (not isinstance(character, str) or not character.strip()):
        raise RadioError("invalid_arguments", "Empty or invalid character binding.")
    found = []
    try:
        _private(home.lstat(), directory=True)
        for path in home.iterdir():
            if not re.fullmatch("[0-9a-f]{64}", path.name):
                continue
            _private(path.lstat(), directory=True)
            try:
                entry = _read(path / "paired.json")
            except FileNotFoundError:
                continue
            identity, name, origin = entry["id"], entry["name"], entry["origin"]
            if not all(isinstance(v, str) and v for v in (identity, name, origin)):
                raise ValueError("Invalid pairing")
            if hashlib.sha256(f"{origin}|{identity}".encode()).hexdigest() != path.name:
                raise ValueError("Pairing mismatch")
            if character is None or character == identity or character.lower() == name.lower():
                found.append((path, identity))
    except FileNotFoundError:
        found = []
    except (OSError, KeyError, ValueError, RecursionError):
        raise RadioError("invalid_binding", "Cannot verify local pairing.") from None
    if not found:
        raise RadioError("unknown_character", "No matching character. Use list for paired names and IDs.")
    if len(found) != 1:
        raise RadioError("ambiguous_selection", "Choose one exact name or stable ID.")
    return found[0]


def _discover(path, character):
    try:
        _private(path.parent.lstat(), directory=True)
        _private(path.lstat(), directory=True)
        info = _read(path / "local.json")
        key, generation, port = info["key"], info["generation"], info["port"]
        if (
            info["id"] != character
            or type(info["v"]) is not int
            or info["v"] != 1
            or type(port) is not int
            or not 1 <= port <= 65535
            or not re.fullmatch(r"[A-Za-z0-9_-]{22}", generation)
            or not re.fullmatch(r"[A-Za-z0-9_-]{43}", key)
        ):
            raise ValueError("Invalid discovery")
        return port, generation, base64.urlsafe_b64decode(key + "=")
    except FileNotFoundError:
        raise RadioError("not_running", "Radio stopped. Ask the operator to run node stillchord.mjs run --as ID on the paired host. Use list to find the ID.") from None
    except (OSError, KeyError, ValueError, TypeError, RecursionError):
        raise RadioError("unavailable", "Invalid local radio discovery.") from None


def _tls(generation, key):
    if not getattr(ssl, "HAS_PSK", False):
        raise RadioError("unavailable", "Use Python 3.13+ with TLS-PSK support.")
    try:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = context.maximum_version = ssl.TLSVersion.TLSv1_2
        # Authentication is exclusively by the owner's private per-run key.
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.set_ciphers(_CIPHER)
        context.set_psk_client_callback(lambda hint: (generation, key))
        return context
    except (ssl.SSLError, ValueError, NotImplementedError, AttributeError):
        raise RadioError("unavailable", "TLS-PSK cipher unavailable in this build.") from None


def _line(stream, request_id, character, op):
    line = stream.readline(32770)
    if not line or (len(line) <= 32768 and not line.endswith(b"\n")):
        raise EOFError
    try:
        if len(line) > 32769 or not line.endswith(b"\n"):
            raise ValueError
        value = _decode(line)
        if type(value.get("v")) is not int or value["v"] != 1:
            raise ValueError
        if value.get("request_id") == request_id:
            if type(value.get("ok")) is not bool or value.get("character", character) != character:
                raise ValueError
            if not value["ok"]:
                error = value["error"]
                if not all(isinstance(error[k], str) for k in ("code", "message")):
                    raise ValueError
            elif (op == "events" or value.get("character") != character
                  or not isinstance(value.get("data"), dict)):
                raise ValueError
        elif (
            op != "events"
            or "request_id" in value
            or value.get("character") != character
            or not isinstance(value.get("type"), str)
        ):
            raise ValueError
        return value
    except (ValueError, TypeError, KeyError, RecursionError):
        raise RadioError("invalid_json", "Invalid or mismatched local response.") from None


class Radio:
    """Bind to one paired character. Each call discovers the current local owner."""

    def __init__(self, character=None, *, home=None, consumer="primary"):
        if not isinstance(consumer, str) or not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,63}", consumer):
            raise RadioError("invalid_arguments", "Invalid consumer name.")
        self._path, self._character = _select(_root(home), character)
        self._consumer = consumer

    @property
    def character(self):
        return self._character

    @property
    def consumer(self):
        return self._consumer

    def _exchange(self, op, args):
        request_id = secrets.token_urlsafe(16)
        packet = dict(v=1, character=self.character, request_id=request_id, op=op, args=args)
        try:
            line = json.dumps(packet, ensure_ascii=False, allow_nan=False,
                              separators=(",", ":")).encode() + b"\n"
        except (TypeError, ValueError, RecursionError):
            raise RadioError("invalid_arguments", "Expected UTF-8 JSON arguments.") from None
        if len(line) > 65536:
            raise RadioError("invalid_arguments", "Request exceeds the local size limit.")
        port, generation, key = _discover(self._path, self.character)
        context = _tls(generation, key)
        dispatched = False
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as raw:
                raw.settimeout(30)
                raw.connect(("127.0.0.1", port))
                with context.wrap_socket(raw) as sock, sock.makefile("rb") as stream:
                    if sock.cipher()[0] != _CIPHER or sock.version() != "TLSv1.2":
                        raise RadioError("unavailable", "Unsupported local radio cipher.")
                    dispatched = True
                    sock.sendall(line)
                    while True:
                        response = _line(stream, request_id, self.character, op)
                        if "request_id" in response:
                            yield response
                            return
                        sock.settimeout(None)
                        yield response
                        if response["type"] == "closed":
                            return
        except (OSError, EOFError):
            if dispatched and op in _WRITES:
                raise RadioError("unknown", "Check receipts or checkpoints before retrying.") from None
            raise RadioError("unavailable", "Radio interrupted. Check status and resume.") from None

    def request(self, op: str, **args) -> dict[str, Any]:
        """Return the complete finite response, including a rejected operation."""
        spec = _COMMANDS.get(op) if isinstance(op, str) else None
        if not spec or spec["kind"] in {"owner", "stream"}:
            raise RadioError("invalid_arguments", "Expected a finite connected operation.")
        if "consumer" in spec["options"]:
            args.setdefault("consumer", self.consumer)
        with closing(self._exchange(op, args)) as exchange:
            return next(exchange)

    def events(self, **args) -> Generator[Record]:
        """Stream through the closed event. An interrupted stream raises RadioError."""
        with closing(self._exchange("events", _filters(args))) as exchange:
            for event in exchange:
                _check(event)
                yield _record(event)

    def _result(self, op, **args):
        return Result(self.request(op, **_filters(args)))

    def status(self, **args):
        return self._result("status", **args)

    def channels(self, **args):
        return self._result("channels", **args)

    def roster(self, channel=None, **args):
        return self._result("roster", **_optional(args, channel=channel))

    def inbox(self, **args):
        return self._result("inbox", **args)

    def history(self, channel=None, **args):
        return self._result("history", **_optional(args, channel=channel))

    def message(self, channel=None, id=None, **args):
        return self._result("message", **_optional(args, channel=channel, id=id))

    def ack(self, channel, **args):
        return self._result("ack", channel=channel, **args)

    def broadcast(self, channel, text, **args):
        return self._result("broadcast", channel=channel, text=text, **args)

    def hail(self, channel, to, text, **args):
        return self._result("hail", channel=channel, to=[to] if isinstance(to, str) else to,
                            text=text, **args)

    def reply(self, channel, id, text, **args):
        if isinstance(args.get("to"), str):
            args["to"] = [args["to"]]
        return self._result("reply", channel=channel, id=id, text=text, **args)

    def receipt(self, operation_id=None, **args):
        return self._result("receipt", **_optional(args, operation_id=operation_id))

    def receipts(self, **args):
        return self._result("receipts", **args)

    def set_status(self, text, **args):
        return self._result("status.set", text=text, **args)

    def clear_status(self, **args):
        return self._result("status.clear", **args)


def _filters(args):
    if "from_" in args:
        if "from" in args:
            raise RadioError("invalid_arguments", "Duplicate sender filter.")
        args["from"] = args.pop("from_")
    return args


def _optional(args, **values):
    args.update((key, value) for key, value in values.items() if value is not None)
    return args


if __name__ == "__main__":
    sys.modules["stillchord"] = sys.modules[__name__]
    from stillchord_cli import main

    raise SystemExit(main())
