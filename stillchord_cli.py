"""Native command client for a running STILLCHORD radio."""

import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata

from stillchord import Radio, RadioError, _CONTRACT as _SCHEMA

_SOURCE = Path(__file__).resolve().parent
_COMMANDS = _SCHEMA["commands"]
_OPTIONS = _SCHEMA["options"]
_VERSION = _SCHEMA["version"]


def _require(value, message):
    if not value:
        raise RadioError("invalid_arguments", message)


def help_text(op=None):
    hints = _SCHEMA["help"]
    if not op:
        lines = [
            f"  {key.replace('.', ' '):16}{spec['description']}"
            for key, spec in _COMMANDS.items()
        ]
        return "\n".join([hints["title"], *lines, *hints["footer"]])
    _require(op in _COMMANDS, "Unknown command. See stillchord --help.")
    cmd = _COMMANDS[op]
    usage = " ".join(cmd["positionals"]).upper()
    flags = [
        ("--" + key.replace("_", "-") + " " + _OPTIONS[key].get("label", "")).rstrip()
        for key in cmd["options"]
    ]
    lines = [
        f"stillchord {op.replace('.', ' ')} {usage}".rstrip(),
        cmd["description"],
        "  ".join(flags),
    ]
    if "text" in cmd["positionals"]:
        lines.append(hints["stdin"])
    if op == "status":
        lines.append(hints["status"])
    if "fields" in cmd["options"]:
        fields = _OPTIONS["fields"]
        lines.extend([
            hints["search"],
            "--fields " + ",".join(fields["selectable"]),
            "Always included: " + ",".join(fields["always"]),
            hints["preview"],
        ])
    if "cursor" in cmd["options"]:
        lines.append(hints["cursor"])
    if cmd.get("transmission"):
        lines.append(hints["transmit"])
    return "\n".join(lines)


def _convert(key, value):
    spec = _OPTIONS[key]
    if spec["type"] == "integer":
        _require(re.fullmatch(r"[1-9][0-9]*", value), "Expected a positive integer.")
        value = int(value) if len(value) <= 16 else spec["range"][1] + 1
    elif spec["type"] == "duration":
        match = re.fullmatch(r"([1-9][0-9]{0,8})([smhd])", value)
        _require(match, "Expected a duration such as 15m, 2h or 1d.")
        value = int(match[1]) * {"s": 1, "m": 60, "h": 3600, "d": 86400}[match[2]]
    if "range" in spec:
        lo, hi = spec["range"]
        _require(lo <= value <= hi, f"Expected {key} in {lo}..{hi}.")
    return value


def _body():
    raw = sys.stdin.buffer.read(8193)
    _require(len(raw) <= 8192, "Text exceeds 8192 bytes.")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeError:
        raise RadioError("invalid_arguments", "Expected UTF-8 text.") from None


def parse(argv):
    """Parse the shell grammar. The radio validates operations and permissions."""
    args, parts = {}, []
    tokens = iter(argv)
    for token in tokens:
        if token == "--":
            parts.extend(tokens)
            break
        if not token.startswith("--"):
            parts.append(token)
            continue
        name, equal, value = token[2:].partition("=")
        key = name.replace("-", "_")
        _require("_" not in name and key in _OPTIONS, "Unknown option. See command help.")
        if _OPTIONS[key]["type"] == "flag":
            _require(not equal, "Boolean flags do not take values.")
            value = True
        elif not equal:
            value = next(tokens, None)
            _require(value is not None and not value.startswith("--"), "Missing option value.")
        if key == "to":
            args.setdefault("to", []).append(value)
        else:
            _require(key not in args, "Duplicate option.")
            args[key] = _convert(key, value)

    op = parts.pop(0) if parts else ""
    _require("." not in op, "Use spaces between commands.")
    if parts and f"{op}.{parts[0]}" in _COMMANDS:
        op += "." + parts.pop(0)
    if args.get("version"):
        return "version", {"json": bool(args.get("json"))}
    if args.get("help") or not argv:
        return "help", {"command": op, "json": bool(args.get("json"))}
    _require(op in _COMMANDS, "Unknown command. See stillchord --help.")
    cmd = _COMMANDS[op]
    if "to" in args and not cmd.get("transmission"):
        _require(len(args["to"]) == 1, "Duplicate filter.")
        args["to"] = args["to"][0]
    if op == "receipt":
        _require("operation_id" not in args, "Pass receipt ID as a positional argument.")
    for key in cmd["positionals"]:
        if key == "text" and args.pop("stdin", False):
            _require(not parts, "Pass --stdin or TEXT, not both.")
            args[key] = _body()
        elif parts:
            args[key] = parts.pop(0)
    _require(not parts, "Unexpected positional argument. See command help.")
    for key in args:
        name = op.replace(".", " ")
        _require(key in cmd["options"] + cmd["positionals"],
                 f"Remove --{key.replace('_', '-')} from {name}. See {name} --help.")
    if "cursor" not in args:
        for key in cmd["positionals"] + cmd.get("required", []):
            _require(key in args, _SCHEMA["missing"][key])
    return op, args


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _literal(value):
    # JSON alone leaves bidi overrides and Unicode separators visible.
    return "".join(
        json.dumps(c)[1:-1] if unicodedata.category(c) in {"Cc", "Cf", "Zl", "Zp"} else c
        for c in _json(value)
    )


def _line(row):
    return " ".join(f"{key}={_literal(value)}" for key, value in row.items())


def render(value, structured):
    if structured:
        return _json(value)
    op = value.get("op", "")
    lines = []
    if value.get("error"):
        lines.append("ERROR " + _line(value["error"]))
    skip = {"v", "ok", "request_id", "op", "data", "page", "error"}
    meta = {k: v for k, v in value.items() if k not in skip}
    if op or meta:
        lines.append((op + " " + _line(meta)).strip())
    data = value.get("data", {})
    summary = {k: v for k, v in data.items() if k != "items"}
    if summary:
        lines.append(_line(summary))
    for item in data.get("items", []):
        if meta.get("channel") and item.get("channel") == meta["channel"]:
            item = {k: v for k, v in item.items() if k != "channel"}
        lines.append(_line(item))
    page = value.get("page")
    if page and not (op == "receipt" and page["stop"] == "end" and page["returned"] == 0):
        lines.append(f"{page['returned']} returned · {page['stop']} · more={page['more']}")
        if page.get("next"):
            command = ["python" if sys.platform == "win32" else "python3", "-m", "stillchord", op]
            if meta.get("character") and op != "list":
                command.extend(["--as", meta["character"]])
            if meta.get("consumer"):
                command.extend(["--consumer", meta["consumer"]])
            if meta.get("offline"):
                command.append("--offline")
            command.extend(["--cursor", page["next"]])
            lines.append("CONTINUE " + " ".join(
                arg if re.fullmatch(r"[A-Za-z0-9_.-]+", arg) else _literal(arg)
                for arg in command
            ))
    return "\n".join(lines)


def _owner_command(argv):
    entry = _SOURCE / "stillchord.mjs"
    message = "This operation requires the Node source installation. Run node stillchord.mjs there."
    if not entry.is_file():
        raise RadioError("unavailable", message)
    try:
        return subprocess.call(["node", str(entry), *argv])
    except OSError:
        raise RadioError("unavailable", message) from None


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    op, structured = "cli", "--json" in argv
    try:
        op, args = parse(argv)
        structured = args.pop("json", False)
        if op in {"help", "version"}:
            if op == "help":
                text = help_text(args["command"])
                data = {"text": text}
            else:
                data = _VERSION
                text = (
                    f"STILLCHORD {data['product']}\n"
                    f"Wire protocol {data['wire']}\n"
                    f"Local contract {data['local']}"
                )
            print(_json({"v": 1, "ok": True, "op": op, "data": data}) if structured else text)
            return 0
        if _COMMANDS[op]["kind"] == "owner" or args.get("offline"):
            return _owner_command(argv)
        radio = Radio(character=args.pop("as", None))
        if op == "events":
            for event in radio.events(**args):
                print(render(event, structured), flush=True)
            return 0
        result = radio.request(op, **args)
    except RadioError as error:
        result = error.response or {
            "v": 1, "ok": False, "op": op,
            "error": {"code": error.code, "message": error.message,
                      "retryable": error.code in {"busy", "not_running"}},
        }
    except KeyboardInterrupt:
        return 130
    except BrokenPipeError:
        return 1
    print(render(result, structured))
    return 0 if result["ok"] else _SCHEMA["exitCodes"].get(result["error"]["code"], 1)
