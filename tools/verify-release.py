"""Install and exercise the four release assets away from the source checkout."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import zipfile


ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "stillchord_contract/commands.json").read_bytes())["version"]
NAME = "stillchord-" + VERSION["product"]
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm")
FLAGS = ["--ignore-scripts", "--no-fund", "--no-audit"]


def verify(dist, work):
    archives = [dist / (NAME + suffix) for suffix in (".zip", ".tar.gz")]
    node = dist / (NAME + "-node.tgz")
    wheel = dist / (NAME + "-py3-none-any.whl")
    assets = [*archives, node, wheel]
    if set(dist.iterdir()) != {*assets, dist / "SHA256SUMS"}:
        raise SystemExit("Expected exactly four packages and SHA256SUMS")
    checksums = [
        f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}"
        for path in assets
    ]
    if sorted((dist / "SHA256SUMS").read_text("ascii").splitlines()) != sorted(checksums):
        raise SystemExit("SHA256SUMS does not match the four release assets")

    env = dict(os.environ, STILLCHORD_HOME=str(work / "state"), PYTHONUTF8="1")
    for key in ("STILLCHORD_CHARACTER", "PYTHONPATH", "PYTHONHOME", "NODE_PATH"):
        env.pop(key, None)

    def run(cwd, *args):
        return subprocess.check_output(args, cwd=cwd, env=env, timeout=180)

    def check_cli(cwd, *command, owner=True):
        version = json.loads(run(cwd, *command, "--version", "--json"))
        if version["data"] != VERSION:
            raise SystemExit(f"Unexpected CLI version in {cwd}")
        if owner:
            result = json.loads(run(cwd, *command, "list", "--json"))
            if result["data"]["items"] != []:
                raise SystemExit("Expected a fresh local radio directory")

    files = None
    for archive in archives:
        target = work / archive.suffix[1:]
        if archive.suffix == ".zip":
            with zipfile.ZipFile(archive) as source:
                source.extractall(target)
        else:
            with tarfile.open(archive) as source:
                source.extractall(target, filter="data")
        root = target / NAME
        if set(target.iterdir()) != {root}:
            raise SystemExit(f"Unexpected archive root in {archive.name}")
        paths = {p.relative_to(root) for p in root.rglob("*") if p.is_file()}
        if files is not None and files != paths:
            raise SystemExit("Source archive file lists differ")
        files = paths
        for path in paths:
            if path.parts[0] in {"AGENTS.md", ".git", "private"}:
                raise SystemExit(f"Private file in {archive.name}")
            if (ROOT / path).read_bytes() != (root / path).read_bytes():
                raise SystemExit(f"Source mismatch in {archive.name} for {path}")
        run(root, NPM, "ci", "--omit=dev", *FLAGS)
        check_cli(root, "node", "stillchord.mjs")
        check_cli(root, sys.executable, "stillchord.py")
        print("PASS", archive.name)

    project = work / "consumer"
    project.mkdir()
    (project / "package.json").write_text('{"private":true}', encoding="ascii")
    run(project, NPM, "install", node, *FLAGS)
    binary = "stillchord.cmd" if os.name == "nt" else "stillchord"
    check_cli(project, project / "node_modules/.bin" / binary)
    run(project, "node", "--input-type=module", "-e", "import { Radio, open } from 'stillchord'")
    print("PASS", node.name)

    run(work, sys.executable, "-m", "venv", "venv")
    windows = os.name == "nt"
    scripts = work / "venv" / ("Scripts" if windows else "bin")
    python = scripts / ("python.exe" if windows else "python")
    run(work, python, "-m", "pip", "install", "--no-index", "--no-deps", wheel)
    # The standalone wheel supplies the connected client. Owner commands
    # require the source distribution, which was checked above.
    check_cli(work, scripts / ("stillchord.exe" if windows else "stillchord"), owner=False)
    check_cli(work, python, "-m", "stillchord", owner=False)
    run(work, python, "-I", "-c", "from stillchord import Radio")
    print("PASS", wheel.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    args = parser.parse_args()
    if not NPM:
        parser.error("npm is required")
    with TemporaryDirectory(prefix="stillchord-release-") as tmp:
        verify(args.dist.resolve(), Path(tmp))
