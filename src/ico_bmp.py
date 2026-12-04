"""生成固定长度的 32 位 BMP ICO 图标数据。

每个尺寸的图标数据长度仅由宽高决定，因此可以用新图标
在 EXE 资源中逐字节原地替换模板图标，而不改变文件长度。
"""
from __future__ import annotations

import io
import struct
from pathlib import Path

from PIL import Image

ICON_SIZES = (256, 128, 64, 48, 32, 16)


def _dib_entry(image: Image.Image, size: int) -> tuple[int, bytes, int, int]:
    image = image.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    header = struct.pack(
        "<IiiHHIIiiII",
        40, size, size * 2, 1, 32, 0, size * size * 4, 0, 0, 0, 0,
    )
    rgba = image.tobytes()
    # RGBA 顶行优先 -> BGRA 底行优先
    bgra = bytearray()
    for y in range(size - 1, -1, -1):
        row = rgba[y * size * 4:(y + 1) * size * 4]
        for x in range(0, len(row), 4):
            r, g, b, a = row[x], row[x + 1], row[x + 2], row[x + 3]
            bgra += bytes((b, g, r, a))
    stride = ((size + 31) // 32) * 4
    and_mask = b"\x00" * (stride * size)
    blob = header + bytes(bgra) + and_mask
    return size, blob, 1, 32


def build_bmp_ico(source: str | Path | Image.Image, sizes=ICON_SIZES) -> bytes:
    """把任意图片转换为固定长度 BMP 条目的 ICO 字节。"""
    if isinstance(source, Image.Image):
        image = source.convert("RGBA")
    else:
        image = Image.open(source).convert("RGBA")

    entries = [_dib_entry(image, s) for s in sizes]
    out = io.BytesIO()
    out.write(struct.pack("<HHH", 0, 1, len(entries)))
    offset = 6 + 16 * len(entries)
    stored = []
    for size, blob, planes, bpp in entries:
        dim = 0 if size >= 256 else size
        out.write(struct.pack("<BBBBHHII", dim, dim, 0, 0, planes, bpp, len(blob), offset))
        stored.append(blob)
        offset += len(blob)
    for blob in stored:
        out.write(blob)
    return out.getvalue()


def ico_blobs(ico_bytes: bytes) -> list[tuple[int, bytes]]:
    """读取 ICO 中每个图像条目的 (尺寸字节, 数据)。"""
    count = struct.unpack_from("<H", ico_bytes, 4)[0]
    result = []
    for i in range(count):
        _, _, _, _, _, _, data_size, data_offset = struct.unpack_from(
            "<BBBBHHII", ico_bytes, 6 + i * 16
        )
        result.append((data_size, ico_bytes[data_offset:data_offset + data_size]))
    return result
