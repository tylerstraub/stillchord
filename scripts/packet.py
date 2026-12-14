"""Produce a deterministic, allowlisted review ZIP after building both offline pages."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import posixpath
import re

sources = [
    "LICENSE", "SPECIFICATION.md", "docs/candidate.md", "docs/principles.md",
    "ROADMAP.md", "SECURITY.md", "CHANGELOG.md", "docs/review.md", "docs/assets/architecture.svg",
    "examples/market-notice.json", "examples/reader-cases.json",
    "conformance/README.md", "conformance/reader.py", "conformance/reader.mjs", "conformance/run.py",
    "demo/wire.js", "demo/README.md", "exercises/first-signal/README.md",
    "exercises/interop/README.md", "exercises/interop/vectors.json", "exercises/interop/profile.md",
    "exercises/cost/README.md", "exercises/cost/scenarios.py", "exercises/cost/observed.csv",
    "exercises/lights/README.md",
]
files = {name: name for name in sources}
for page in ("First-Signal.html", "Terminal-59.html"):
    files[page] = "build/" + page

start = """# STILLCHORD · First Signal 0.2.0-alpha.1

Extract this folder first. Open [First Signal](First-Signal.html) in a current Chrome browser.
Both roles and their keys live in the tab. No live service or wallet is involved.

- [Two-minute walkthrough and findings](docs/candidate.md)
- [Discovery draft](SPECIFICATION.md) and [reader checks](conformance/README.md)
- [Earlier Terminal 59 demo](Terminal-59.html)

Run the reader checks from the extracted root with Python 3, cryptography and Node 22.
The research notes describe additional experiments whose full source lives in the repository.
The included checks need no Sui installation. See [license](LICENSE).
"""


def offline_links(name, text):
    # Keep offline navigation local. Source-only references retain their visible text.
    def replace(match):
        label, url = match.groups()
        target = posixpath.normpath(posixpath.join(posixpath.dirname(name), url.split("#")[0]))
        if "://" in url or url.startswith("#") or target in files:
            return match.group()
        return label
    return re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", replace, text)


entries = {"START-HERE.md": start.encode(), "package.json": b'{"type":"module","private":true}\n'}
for name, source in files.items():
    data = Path(source).read_bytes()
    if name.endswith(".md"):
        data = offline_links(name, data.decode()).encode()
    entries[name] = data
entries["SHA256SUMS"] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                                for name, data in entries.items()).encode()
with ZipFile("build/STILLCHORD-review.zip", "w") as packet:
    for name, data in entries.items():
        packet.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
