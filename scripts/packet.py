"""Build the offline review packet after npm run export."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

files = {
    "START-HERE.md": "docs/review.md",
    "architecture.svg": "docs/assets/architecture.svg",
    "LICENSE.txt": "LICENSE",
    "Terminal-59.html": "build/Terminal-59.html",
    "market-notice.json": "examples/market-notice.json",
    "reader-cases.json": "examples/reader-cases.json",
}
with ZipFile("build/STILLCHORD-review.zip", "w") as packet:
    for name, path in files.items():
        packet.writestr(ZipInfo(name), Path(path).read_bytes(), compress_type=ZIP_DEFLATED)
