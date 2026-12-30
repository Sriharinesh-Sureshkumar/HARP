"""Read heights straight from a USGS survey file (a tiled, LZW-packed TIFF) without downloading it all.

Such a file also holds smaller copies of itself. We read the copy with a height every 4 m, and
only the blocks we need. Used by build_ground.py.
"""

import array
import math
import struct
import urllib.request

URL = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/{0}/TIFF/{1}_{2}_{0}.tif"

def utm12(lat, lon):
    """Degrees to metres east and north in UTM zone 12, the grid these files use (Krueger's series)."""
    a, f = 6378137.0, 1 / 298.257222101  # GRS80
    n = f / (2 - f)
    radius = a / (1 + n) * (1 + n**2 / 4 + n**4 / 64)
    alpha = (n / 2 - 2 * n**2 / 3 + 5 * n**3 / 16, 13 * n**2 / 48 - 3 * n**3 / 5, 61 * n**3 / 240)
    e = 2 * math.sqrt(n) / (1 + n)
    phi, lam = math.radians(lat), math.radians(lon + 111)
    t = math.sinh(math.atanh(math.sin(phi)) - e * math.atanh(e * math.sin(phi)))
    xi, eta = math.atan2(t, math.cos(lam)), math.asinh(math.sin(lam) / math.hypot(t, math.cos(lam)))
    north = xi + sum(c * math.sin(2 * j * xi) * math.cosh(2 * j * eta) for j, c in enumerate(alpha, 1))
    east = eta + sum(c * math.cos(2 * j * xi) * math.sinh(2 * j * eta) for j, c in enumerate(alpha, 1))
    return 500000 + 0.9996 * radius * east, 0.9996 * radius * north


def unpack_lzw(data, size):
    """TIFF's LZW: codes of 9 to 12 bits, each standing for a run of bytes seen before."""
    out, table, width, previous = bytearray(), [bytes((i,)) for i in range(256)] + [b"", b""], 9, None
    held = bits = 0
    for byte in data:
        held = (held << 8 | byte) & 0xFFFFFFFF
        bits += 8
        if bits < width:
            continue
        bits -= width
        code = held >> bits & (1 << width) - 1
        if code == 256:
            del table[258:]
            width, previous = 9, None
            continue
        if code == 257:
            break
        if previous is None:
            run = table[code]
        else:
            run = table[code] if code < len(table) else previous + previous[:1]
            table.append(previous + run[:1])
            if len(table) >= (1 << width) - 1 and width < 12:
                width += 1
        out += run
        previous = run
    if len(out) != size:
        raise SystemExit(f"A survey block unpacked to {len(out)} bytes, not {size}.")
    return bytes(out)


class Survey:
    def __init__(self, project, start, square, cache):
        self.url, self.name, self.cache, self.blocks = URL.format(project, start, square), f"{project}_{square}", cache, {}
        head = self.fetch(0, 65536)
        place = struct.unpack("<I", head[4:8])[0]
        for level in range(3):  # 1 m, 2 m, then the 4 m copy
            tags = {}
            for i in range(struct.unpack_from("<H", head, place)[0]):
                tag, kind, count, value = struct.unpack_from("<HHII", head, place + 2 + 12 * i)
                tags[tag] = value & 0xFFFF if kind == 3 and count == 1 else (value, count)
            if level == 0:
                scale = struct.unpack_from("<d", head, tags[33550][0])[0]
                _, _, _, self.west, self.north, _ = struct.unpack_from("<6d", head, tags[33922][0])
                full = tags[256]
            place = struct.unpack_from("<I", head, place + 2 + 12 * len(tags))[0]
        if (tags[259], tags[317], tags[339]) != (5, 1, 3) or tags[322] != tags[323]:
            raise SystemExit("The survey file is packed in a way this reader does not know.")
        self.side = tags[322]  # of a block, in heights
        self.wide, self.high = tags[256], tags[257]
        self.cell = scale * full / self.wide
        where, count = tags[324]
        sizes = tags[325][0]
        self.offsets = struct.unpack_from(f"<{count}I", head, where)
        self.sizes = struct.unpack_from(f"<{count}I", head, sizes)

    def fetch(self, start, count):
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{start + count - 1}", "User-Agent": "road-data-research/1.0"})
        with urllib.request.urlopen(request, timeout=120) as reply:
            return reply.read()

    def block(self, column, row):
        if (column, row) not in self.blocks:
            path = self.cache / f"survey_{self.name}_{column}_{row}.f32"
            if not path.exists():
                k = row * math.ceil(self.wide / self.side) + column
                path.write_bytes(unpack_lzw(self.fetch(self.offsets[k], self.sizes[k]), 4 * self.side**2) if self.sizes[k] else b"")
            self.blocks[column, row] = array.array("f", path.read_bytes())
        return self.blocks[column, row]

    def pixel(self, i, j):
        if not (0 <= i < self.wide and 0 <= j < self.high):
            return None
        block = self.block(i // self.side, j // self.side)
        height = block[(j % self.side) * self.side + i % self.side] if block else -1
        return height if 1000 < height < 3500 else None  # anything else marks a missing height

    def height(self, east, north):
        """Between the four nearest pixel centres. At the edge of a file, from those that exist. None if none do."""
        u, v = (east - self.west) / self.cell - 0.5, (self.north - north) / self.cell - 0.5
        i, j = math.floor(u), math.floor(v)
        f, g = u - i, v - j
        total = shares = 0
        for column, row, share in ((i, j, (1 - f) * (1 - g)), (i + 1, j, f * (1 - g)), (i, j + 1, (1 - f) * g), (i + 1, j + 1, f * g)):
            height = self.pixel(column, row)
            if height is not None:
                total, shares = total + share * height, shares + share
        return total / shares if shares > 1e-9 else None
