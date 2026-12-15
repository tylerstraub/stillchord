"""Generate a transport key for your own gateway, outside the checkout."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import sys

if len(sys.argv) != 2:
    sys.exit("Usage: python3 tools/relay-key.py NEW_PRIVATE_DIRECTORY")
root = Path(sys.argv[1]).resolve()
if root.is_relative_to(Path(__file__).resolve().parents[1]):
    sys.exit("Choose a private directory outside the repository")
os.umask(0o077)
root.mkdir(mode=0o700, exist_ok=False)
token = secrets.token_urlsafe(32)
digest = base64.b64encode(hashlib.sha256(token.encode("ascii")).digest()).decode()
(root / "access.key").write_text(token + "\n")
(root / "secret.json").write_text(json.dumps({"ACCESS_HASH": digest}) + "\n")
(root / "secret.env").write_text("ACCESS_HASH=" + digest + "\n")
print("Created access.key for clients and secret.json for the Worker. Keep both private.")
