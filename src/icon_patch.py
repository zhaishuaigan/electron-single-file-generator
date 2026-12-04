"""Windows PE 图标资源替换（纯 ctypes，无第三方依赖）。

用于在生成阶段把用户选择的图标写入 EXE 资源，
使资源管理器中显示的图标与设置一致。
"""
from __future__ import annotations

import ctypes
import struct
from ctypes import wintypes
from pathlib import Path

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

kernel32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
kernel32.BeginUpdateResourceW.restype = wintypes.HANDLE
kernel32.UpdateResourceW.argtypes = [
    wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p,
    wintypes.WORD, ctypes.c_void_p, wintypes.DWORD,
]
kernel32.UpdateResourceW.restype = wintypes.BOOL
kernel32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
kernel32.EndUpdateResourceW.restype = wintypes.BOOL

RT_ICON = 3
RT_GROUP_ICON = 14
RT_VERSION = 16
RT_MANIFEST = 24
LANG_NEUTRAL = 0


def _as_cbuffer(data: bytes):
    buf = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    return buf, len(data)


def _parse_ico(data: bytes) -> list[dict]:
    if len(data) < 6:
        raise ValueError("图标文件无效（太短）")
    reserved, typ, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or typ != 1 or count == 0:
        raise ValueError("不是有效的 ICO 图标文件")
    images = []
    for i in range(count):
        off = 6 + i * 16
        if off + 16 > len(data):
            raise ValueError("图标目录损坏")
        width, height, colors, _, planes, bpp, size, img_off = struct.unpack_from(
            "<BBBBHHII", data, off
        )
        blob = data[img_off:img_off + size]
        if len(blob) != size:
            raise ValueError("图标数据不完整")
        images.append({
            "width": width,
            "height": height,
            "colors": colors,
            "planes": planes,
            "bpp": bpp,
            "size": size,
            "blob": blob,
        })
    return images


def _last_error(action: str) -> None:
    err = ctypes.get_last_error()
    raise OSError(f"{action}失败，Windows 错误码 {err}")


def set_manifest_resource(exe_path: str | Path, manifest: bytes) -> None:
    """替换 EXE 清单，显式声明 asInvoker，避免 Windows 自动提权。"""
    handle = kernel32.BeginUpdateResourceW(str(exe_path), False)
    if not handle:
        _last_error("打开资源更新句柄")
    try:
        buf, size = _as_cbuffer(manifest)
        if not kernel32.UpdateResourceW(
            handle, ctypes.c_void_p(RT_MANIFEST), ctypes.c_void_p(1),
            LANG_NEUTRAL, buf, size,
        ):
            _last_error("写入清单资源")
    finally:
        if not kernel32.EndUpdateResourceW(handle, False):
            _last_error("提交清单资源")


def set_version_resource(exe_path: str | Path, version_blob: bytes) -> None:
    """把一段 VS_VERSIONINFO 二进制写入 EXE 的版本资源。"""
    handle = kernel32.BeginUpdateResourceW(str(exe_path), False)
    if not handle:
        _last_error("打开资源更新句柄")
    try:
        buf, size = _as_cbuffer(version_blob)
        if not kernel32.UpdateResourceW(
            handle, ctypes.c_void_p(RT_VERSION), ctypes.c_void_p(1),
            LANG_NEUTRAL, buf, size,
        ):
            _last_error("写入版本资源")
    finally:
        if not kernel32.EndUpdateResourceW(handle, False):
            _last_error("提交版本资源")


def replace_exe_icon(exe_path: str | Path, icon_path: str | Path) -> None:
    """把 icon_path 中的图标写入 exe_path 的图标资源。"""
    exe_path = str(exe_path)
    icon_path = str(icon_path)
    images = _parse_ico(Path(icon_path).read_bytes())

    handle = kernel32.BeginUpdateResourceW(exe_path, False)
    if not handle:
        _last_error("打开资源更新句柄")

    try:
        group = bytearray(struct.pack("<HHH", 0, 1, len(images)))
        for index, image in enumerate(images, start=1):
            buf, size = _as_cbuffer(image["blob"])
            if not kernel32.UpdateResourceW(
                handle, ctypes.c_void_p(RT_ICON), ctypes.c_void_p(index),
                LANG_NEUTRAL, buf, size,
            ):
                _last_error(f"写入图标 {index}")
            group += struct.pack(
                "<BBBBHHIH",
                image["width"], image["height"], image["colors"], 0,
                image["planes"], image["bpp"], image["size"], index,
            )

        buf, size = _as_cbuffer(bytes(group))
        if not kernel32.UpdateResourceW(
            handle, ctypes.c_void_p(RT_GROUP_ICON), ctypes.c_void_p(1),
            LANG_NEUTRAL, buf, size,
        ):
            _last_error("写入图标组")
    finally:
        if not kernel32.EndUpdateResourceW(handle, False):
            _last_error("提交资源更新")
