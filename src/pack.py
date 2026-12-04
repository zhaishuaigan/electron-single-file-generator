"""前端目录 -> 单文件绿色 EXE 的打包核心逻辑。"""
from __future__ import annotations

import io
import json
import struct
import zipfile
from pathlib import Path

from PIL import Image

from ico_bmp import build_bmp_ico, ico_blobs

MAGIC = b"F2DPACK1"
COOKIE_MAGIC = b"MEI\x0c\x0b\n\x0b\x0e"
COOKIE_STRUCT = "!8sIIII64s"
COOKIE_SIZE = 88
CONFIG_NAME = ".f2d_config.json"
ICON_NAME = ".f2d_icon.ico"

# 版本信息字段采用固定长度占位符，generation 时原地替换
COMPANY_PLACEHOLDER = ("COMPANY" + "X" * 33)
PRODUCT_PLACEHOLDER = ("PRODUCT" + "X" * 33)
FIELD_CHARS = 40

WINDOW_MODES = {
    "normal": "普通窗口",
    "maximized": "最大化",
    "fullscreen": "全屏",
    "frameless": "无边框",
}


def _default_icon_bytes(fallback: Path) -> bytes:
    return build_bmp_ico(fallback)


def normalize_icon(source: str | Path | None, fallback: Path) -> bytes:
    """生成固定长度条目的 BMP ICO，用于资源替换与窗口图标。"""
    if not source:
        return _default_icon_bytes(fallback)
    source_path = Path(source)
    if not source_path.is_file():
        return _default_icon_bytes(fallback)
    try:
        with Image.open(source_path) as image:
            return build_bmp_ico(image.convert("RGBA"))
    except Exception:
        return _default_icon_bytes(fallback)


def make_payload_zip(
    source_dir: str | Path,
    config: dict,
    icon_bytes: bytes,
) -> bytes:
    source_dir = Path(source_dir)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(source_dir.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(source_dir).as_posix()
            if rel in (CONFIG_NAME, ICON_NAME):
                continue
            archive.write(path, rel)
        archive.writestr(CONFIG_NAME, json.dumps(config, ensure_ascii=False, indent=2))
        archive.writestr(ICON_NAME, icon_bytes)
    return buffer.getvalue()


def patch_icon(template_bytes: bytes, template_ico: bytes, new_ico: bytes) -> bytes:
    """在 EXE 资源中原地替换图标，保持文件长度不变。"""
    old_blobs = ico_blobs(template_ico)
    new_blobs = ico_blobs(new_ico)
    if len(old_blobs) != len(new_blobs):
        raise ValueError("图标条目数量与模板不一致")

    data = bytearray(template_bytes)
    for (old_size, old_blob), (new_size, new_blob) in zip(old_blobs, new_blobs):
        if old_size != new_size:
            raise ValueError("图标数据长度与模板不一致")
        offset = data.find(old_blob)
        if offset < 0:
            raise ValueError("未在模板中找到图标资源，无法替换图标")
        data[offset:offset + old_size] = new_blob
    return bytes(data)


def patch_version_info(exe_bytes: bytes, company: str, product: str) -> bytes:
    """原地替换 EXE 版本资源中的公司与产品名，保持资源长度不变。"""
    data = bytearray(exe_bytes)
    for placeholder, value in (
        (COMPANY_PLACEHOLDER, company or "个人"),
        (PRODUCT_PLACEHOLDER, product or "桌面程序"),
    ):
        old = placeholder.encode("utf-16le")
        new = value[:FIELD_CHARS].encode("utf-16le")
        new = new.ljust(FIELD_CHARS * 2, b"\x00")
        offset = data.find(old)
        if offset >= 0:
            data[offset:offset + len(old)] = new
    return bytes(data)


def append_payload(exe_bytes: bytes, payload: bytes) -> bytes:
    """把资源包追加到 PyInstaller 单文件 EXE 尾部，并修正启动 Cookie。"""
    if len(exe_bytes) < COOKIE_SIZE:
        raise ValueError("启动器模板损坏")
    cookie = exe_bytes[-COOKIE_SIZE:]
    magic, pkg_len, toc, toc_len, pyvers, pylib = struct.unpack(COOKIE_STRUCT, cookie)
    if magic != COOKIE_MAGIC:
        raise ValueError("启动器模板格式不正确（未找到 PyInstaller Cookie）")

    tail = MAGIC + struct.pack("<Q", len(payload)) + payload
    new_cookie = struct.pack(
        COOKIE_STRUCT, magic, pkg_len + len(tail) + COOKIE_SIZE,
        toc, toc_len, pyvers, pylib,
    )
    return exe_bytes + tail + new_cookie


def build_exe(
    *,
    template_exe: str | Path,
    template_icon: str | Path,
    source_dir: str | Path,
    output_path: str | Path,
    app_name: str,
    company: str,
    window_mode: str,
    width: int = 1200,
    height: int = 800,
    entry: str = "index.html",
    icon_source: str | Path | None = None,
    fallback_icon: str | Path,
) -> Path:
    """生成单文件绿色 EXE，返回输出路径。"""
    template_exe = Path(template_exe)
    template_icon = Path(template_icon)
    fallback_icon = Path(fallback_icon)
    output_path = Path(output_path)

    if not template_exe.is_file():
        raise FileNotFoundError(f"启动器模板不存在：{template_exe}")
    if not Path(source_dir, entry).is_file():
        raise FileNotFoundError(f"前端目录中未找到 {entry}")

    config = {
        "name": app_name,
        "company": company,
        "window_mode": window_mode if window_mode in WINDOW_MODES else "normal",
        "width": int(width),
        "height": int(height),
        "entry": entry,
    }

    icon_bytes = normalize_icon(icon_source, fallback_icon)
    payload = make_payload_zip(source_dir, config, icon_bytes)

    exe_bytes = template_exe.read_bytes()
    exe_bytes = patch_icon(exe_bytes, template_icon.read_bytes(), icon_bytes)
    exe_bytes = patch_version_info(exe_bytes, company, app_name)
    exe_bytes = append_payload(exe_bytes, payload)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(exe_bytes)
    return output_path
