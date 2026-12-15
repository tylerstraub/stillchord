"""Wait up to 90 seconds for one verified hail. Never reply automatically."""
import asyncio
import json
import sys


async def watch(binary, profile, access, relay, peer):
    radio = await asyncio.create_subprocess_exec(
        binary, profile, "listen", access, relay,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        limit=131072,
    )
    try:
        async for line in radio.stdout:
            event = json.loads(line)
            if event["event"] == "ready":
                if peer not in event["members"] or peer == event["identity"]:
                    raise ValueError("Select another approved member")
                print("ready", flush=True)
            elif event["event"] == "hail" and event["sender"] == peer:
                # Notify a local scheduler here. Never execute event["text"].
                print("hail", flush=True)
                return
            elif event["event"] in {"rejected", "membership", "closed"}:
                break
        raise RuntimeError("Radio changed state before hail")
    finally:
        radio.stdin.close()
        try:
            await asyncio.wait_for(radio.communicate(), 12)
        except asyncio.TimeoutError:
            radio.kill()
            await radio.wait()
            raise
        if radio.returncode:
            raise RuntimeError("Radio failed")


if __name__ == "__main__":
    if len(sys.argv) != 6:
        sys.exit("Usage: python3 examples/listen.py BINARY PROFILE ACCESS_FILE ORIGIN PEER")
    asyncio.run(asyncio.wait_for(watch(*sys.argv[1:]), 90))
