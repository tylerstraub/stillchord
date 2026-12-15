"""Render the six bars of STILLCHORD's 40 × 32 mark to opaque RGB icons."""
from pathlib import Path
from struct import pack
from zlib import compress, crc32


def chunk(kind, data):
    return pack(">I", len(data)) + kind + data + pack(">I", crc32(kind + data))


def render(size, width):
    bars = [(2, 12, 20), (9, 6, 26), (16, 0, 32),
            (24, 7, 25), (31, 3, 29), (38, 11, 21)]
    scale = width / 40
    pixels = bytearray()
    for y in range(size):
        pixels.extend(b'\0' + bytes.fromhex('101315') * size)
        for x, start, end in bars:
            if round(size / 2 + (start - 16) * scale) <= y < round(size / 2 + (end - 16) * scale):
                left = round(size / 2 + (x - 22) * scale)
                right = round(size / 2 + (x - 18) * scale)
                offset = y * (size * 3 + 1) + 1 + left * 3
                pixels[offset:offset + (right - left) * 3] = bytes.fromhex('ff7237') * (right - left)
    return (b'\x89PNG\r\n\x1a\n' +
            chunk(b'IHDR', pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', compress(pixels, 9)) + chunk(b'IEND', b''))


root = Path(__file__).resolve().parents[1] / "relay"
for name, size, width in [('icon', 192, 148), ('icon', 512, 400),
                          ('maskable', 512, 352), ('apple', 180, 128)]:
    (root / f'{name}-{size}.png').write_bytes(render(size, width))
