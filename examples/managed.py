"""One authorized synthetic exchange. No transcript, retry or model wake."""
import argparse
import asyncio
import hashlib
import json
import stat
import os
from contextlib import asynccontextmanager


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


async def receive(process):
    line = await process.stdout.readline()
    require(line, "radio ended without a close event")
    return json.loads(line)


@asynccontextmanager
async def radio(character):
    """Use a persistent pipe even under noninteractive command runners."""
    process = await asyncio.create_subprocess_exec(
        os.getenv("STILLCHORD_BIN", "./stillchord-linux-x86_64"), "run", character,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, limit=262144,
    )
    try:
        yield process
    finally:
        process.stdin.close()
        try:
            async with asyncio.timeout(15):
                while True:
                    event = await receive(process)
                    if event["event"] == "closed":
                        require(event["code"] == 1000, "abnormal close")
                        break
                    require(event["event"] not in {"gap", "rejected", "refused", "declined"},
                            "radio fault during close")
                require(await process.wait() == 0, "radio exited unsuccessfully")
                print("closed 1000, exit 0", flush=True)
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()


async def transmit(process, channel, target, reply=None):
    command = {"channel": channel, "to": target, "text": "Synthetic radio check"}
    if reply:
        command["reply_to"] = reply
    process.stdin.write((json.dumps(command) + "\n").encode())
    await process.stdin.drain()


def check_peer(path, binding):
    digest = hashlib.sha256(json.dumps(binding).encode()).digest()
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as baseline:
            mode = os.fstat(fd).st_mode
            require(stat.S_ISREG(mode) and not mode & 0o077, "expected private file")
            require(baseline.read(len(digest) + 1) == digest, "peer continuity mismatch")
        print("peer continuity verified", flush=True)
    else:
        with os.fdopen(fd, "wb") as baseline:
            baseline.write(digest)
        print("peer baseline recorded", flush=True)


async def exchange(opts):
    async with radio(opts.character) as process:
        async with asyncio.timeout(120):
            pinned = reference = None
            sent = False
            while True:
                event = await receive(process)
                kind = event["event"]
                require(kind not in {"gap", "declined", "refused", "closed", "rejected"},
                        "radio event: " + kind)
                if event.get("replayed"):
                    continue
                if kind == "ready":
                    require(event["name"] == opts.character, "unexpected character")
                    channels = [c for c in event["channels"] if c["name"] == opts.channel]
                    if not channels and not pinned:
                        continue
                    require(len(channels) == 1, "channel changed")
                    channel = channels[0]
                    peers = [m for m in channel["members"] if m["name"] == opts.peer]
                    if not peers and not pinned:
                        continue
                    require(len(peers) == 1, "peer changed")
                    peer = peers[0]
                    own = next(m for m in channel["members"] if m["id"] == event["agent"])
                    binding = (channel["id"], event["agent"], own["identity"],
                               peer["id"], peer["identity"])
                    require(all(binding), "missing member identity")
                    current = (channel["id"], channel["epoch"], peer["id"], binding)
                    require(pinned in (None, current), "membership changed")
                    if not pinned:
                        if not (channel["send"] and peer["send"] and peer["online"]
                                and peer["installed"] == channel["epoch"]):
                            continue
                        if opts.check_peer:
                            check_peer(opts.check_peer, binding)
                        pinned = current
                        print("ready epoch", channel["epoch"], "members",
                              len(channel["members"]), flush=True)
                        if opts.mode == "hail":
                            await transmit(process, opts.channel, opts.peer)
                            sent = True
                elif kind == "accepted":
                    require(sent and pinned and event["channel"] == pinned[0]
                            and event["to"] == pinned[2], "unexpected submission")
                    if opts.mode == "answer":
                        require(event["reply_to"] == reference, "wrong reply reference")
                        print("correlated reply accepted", flush=True)
                        return
                    reference = event["id"]
                elif kind == "hail" and pinned and event["channel"] == pinned[0]:
                    require(event["sender"] == pinned[2] and event["epoch"] == pinned[1],
                            "unexpected sender or epoch")
                    if opts.mode == "hail":
                        require(reference and event.get("reply_to") == reference,
                                "unexpected reply")
                        print("correlated reply verified", flush=True)
                        return
                    if not sent:
                        reference = event["id"]
                        await transmit(process, opts.channel, opts.peer, reference)
                        sent = True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["hail", "answer"])
    parser.add_argument("character")
    parser.add_argument("channel")
    parser.add_argument("peer")
    parser.add_argument("--check-peer", metavar="FILE",
                        help="record or verify both identities in a private directory")
    asyncio.run(exchange(parser.parse_args()))
