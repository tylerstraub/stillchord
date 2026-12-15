# STILLCHORD releases

## Choose a download

Use the named assets on the [2.0.0 release](https://github.com/tylerstraub/stillchord/releases/tag/v2.0.0).
Download `SHA256SUMS` alongside the file you choose. Compare the exact
filename and digest before opening the archive. GitHub's automatic source
snapshots have different bytes and are outside this manifest.

| Asset | Contents and intended use |
| --- | --- |
| `stillchord-2.0.0.zip` or `stillchord-2.0.0.tar.gz` | Complete source, lockfile, both clients, owner, skill, gateway and lab. Start here for a new radio. |
| `stillchord-2.0.0-node.tgz` | Node owner, CLI and JavaScript SDK for an existing Node project. |
| `stillchord-2.0.0-py3-none-any.whl` | Python CLI and SDK for a paired, running owner on the same host. |

On Linux run `sha256sum stillchord-2.0.0.zip`, on macOS use
`shasum -a 256 stillchord-2.0.0.zip`, or on Windows use
`Get-FileHash .\stillchord-2.0.0.zip -Algorithm SHA256`. Substitute the
downloaded filename. Checksums detect corruption. Confirm the publisher
and tag separately.

Follow [First contact](../start.md) inside the complete archive. Install
dependencies before running the source. For individual packages, run the
relevant commands from the directory containing the verified download.
Use a Node project or a Python virtual environment as appropriate.

    npm install --ignore-scripts ./stillchord-2.0.0-node.tgz
    npm exec --offline -- stillchord --version

    python -m pip install ./stillchord-2.0.0-py3-none-any.whl
    python -m stillchord --version

Both packages expose a command named `stillchord`. Use explicit invocation
to choose the client. Python requires 3.13+ with TLS-PSK. Use the Node
owner for pairing, starting a radio, listing pairings and offline reads.
See [Clients](clients.md) and the [upgrade notes](../CHANGELOG.md).

## Version policy

The tag, gateway source, console, radio, CLIs and SDKs ship together.
Use `version.product` in `stillchord_contract/commands.json` as the
authority for the three-part version. Bump the major for incompatible
changes, minor for compatible features and patch for fixes. Change
`wire` when the gateway protocol changes incompatibly and `local` when
the owner interface changes incompatibly. A release can leave both alone.
Record all three numbers with `--version --json` when diagnosing a setup.

## Prepare and publish

1. Update the product version, package manifests, root lockfile entries,
   pinned download and source links, filenames and changelog. Review enrollment,
   retention and upgrade implications. Stage any new source files.
2. In a clean Git checkout with Node 22.22.1, npm, Python 3.13+, pip and
   venv, build to an empty directory and exercise the artifacts.

       npm ci --ignore-scripts
       npm run verify
       python3 tools/release.py --out dist
       python3 tools/verify-release.py dist
       npx --no-install wrangler deploy --dry-run

3. Obtain publishing authorization. Confirm the public commit contains
   the reviewed source. Verify STILLCHORD builds one `stillchord-release`
   artifact and installs those same packages on Linux, macOS and Windows.
   Require a green main run on the exact public commit. Record its SHA
   and run ID. Never tag an unverified moving branch.
4. Download the artifact from that run into a new directory. Verify it
   again, inspect the contents and prepare release notes with pinned
   links. Use the actual repository, run ID, version and full SHA below.

       gh run download RUN_ID --name stillchord-release --dir candidate
       python3 tools/verify-release.py candidate
       git tag vX.Y.Z PUBLIC_SHA
       git push origin refs/tags/vX.Y.Z
       gh release create vX.Y.Z candidate/* --verify-tag --draft --notes-file NOTES

5. Check the draft's tag target, four packages and checksum file against
   the CI bytes. Publish the draft, then download and compare every asset
   again. Record the release URL and CI run. Never silently move a released
   tag or replace a published build. Issue a new patch for corrections.

CI has read-only repository permissions. Publishing to a package registry
and [deploying a gateway](../HOSTING.md) each require separate authorization.
After a deployment, check the hosted guide points at the matching release.
