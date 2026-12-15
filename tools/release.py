"""Build the public source distributions and clients from a Git checkout."""

import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
# Use ZIP's epoch for stable archive metadata across checkouts.
EPOCH = 315532800


def stage(source):
    # Git supplies the public paths, executable bits and export-ignore policy.
    # Read the working copies so a local build can test edits before commit.
    tree = subprocess.check_output(["git", "write-tree"], cwd=ROOT).strip().decode()
    archive = subprocess.check_output(["git", "archive", "--format=tar", tree], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        for entry in files:
            if entry.isdir():
                continue
            if entry.name.split("/")[0] in {"AGENTS.md", "private", ".git"}:
                raise ValueError("Unexpected private path in Git export")
            path = ROOT / entry.name
            if not entry.isfile() or path.resolve() != path or not path.is_relative_to(ROOT):
                raise ValueError(f"Expected a regular source file: {entry.name}")
            dest = source / entry.name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
            yield entry.name, 0o755 if entry.mode & 0o111 else 0o644


def archives(source, modes, output, name):
    with (
        zipfile.ZipFile(output / f"{name}.zip", "w") as zipped,
        gzip.GzipFile(output / f"{name}.tar.gz", "wb", mtime=EPOCH) as compressed,
        tarfile.open(fileobj=compressed, mode="w") as tar,
    ):
        for path, mode in modes.items():
            data = (source / path).read_bytes()
            info = zipfile.ZipInfo(f"{name}/{path}")
            info.create_system = 3
            info.external_attr = (0o100000 | mode) << 16
            zipped.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
            member = tarfile.TarInfo(info.filename)
            member.size, member.mode, member.mtime = len(data), mode, EPOCH
            tar.addfile(member, io.BytesIO(data))


def build(work, out):
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise SystemExit(f"Choose an empty output directory: {out}")
    source, output = work / "source", work / "assets"
    output.mkdir()
    modes = dict(stage(source))
    schema = json.loads((source / "stillchord_contract/commands.json").read_bytes())
    version = schema["version"]["product"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected a stable product version")
    name = f"stillchord-{version}"
    archives(source, modes, output, name)
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("npm is required to build the Node client")
    subprocess.run(
        [npm, "pack", "--ignore-scripts", "--pack-destination", str(output)],
        cwd=source, check=True,
    )
    (output / f"{name}.tgz").rename(output / f"{name}-node.tgz")
    subprocess.run(
        [sys.executable, "-m", "pip", "wheel", "--no-deps", "--wheel-dir", str(output), "."],
        cwd=source, env=dict(os.environ, SOURCE_DATE_EPOCH=str(EPOCH)), check=True,
    )
    if not (output / f"{name}-py3-none-any.whl").is_file():
        raise ValueError("Expected a matching pure Python wheel")
    with (output / "SHA256SUMS").open("w", encoding="ascii", newline="\n") as sums:
        for path in sorted(output.glob("stillchord-*")):
            sums.write(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n")
    for asset in output.iterdir():
        shutil.copyfile(asset, out / asset.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("dist"))
    with tempfile.TemporaryDirectory() as temp:
        build(Path(temp), parser.parse_args().out)
