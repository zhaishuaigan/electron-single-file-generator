"""生成的 EXE 所使用的启动器：解包前端资源并用系统 WebView 显示。"""
from __future__ import annotations

import functools
import hashlib
import io
import json
import os
import shutil
import struct
import sys
import tempfile
import threading
import urllib.parse
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAGIC = b"F2DPACK1"
CONFIG_NAME = ".f2d_config.json"
ICON_NAME = ".f2d_icon.ico"


def _read_payload() -> bytes:
    exe = sys.executable if getattr(sys, "frozen", False) else __file__
    with open(exe, "rb") as handle:
        data = handle.read()
    index = data.rfind(MAGIC)
    if index < 0:
        raise RuntimeError("程序资源损坏：未找到内嵌前端数据")
    length = struct.unpack_from("<Q", data, index + 8)[0]
    payload = data[index + 16:index + 16 + length]
    if len(payload) != length:
        raise RuntimeError("程序资源损坏：内嵌数据不完整")
    return payload


def _extract(payload: bytes) -> str:
    key = hashlib.sha256(payload).hexdigest()[:12]
    target = os.path.join(tempfile.gettempdir(), "F2DApp_" + key)
    ready = os.path.join(target, ".f2d_ready")
    if os.path.isfile(ready):
        return target

    staging = target + "_new"
    shutil.rmtree(staging, ignore_errors=True)
    os.makedirs(staging, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        for info in archive.infolist():
            name = info.filename.replace("\\", "/")
            parts = [part for part in name.split("/") if part not in ("", ".", "..")]
            if not parts:
                continue
            destination = os.path.join(staging, *parts)
            if info.is_dir():
                os.makedirs(destination, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(destination), exist_ok=True)
            with archive.open(info) as source, open(destination, "wb") as output:
                shutil.copyfileobj(source, output)

    with open(os.path.join(staging, ".f2d_ready"), "w", encoding="utf-8") as handle:
        handle.write("ok")
    if os.path.isdir(target):
        shutil.rmtree(target, ignore_errors=True)
    os.replace(staging, target)
    return target


def _load_config(root: str) -> dict:
    path = os.path.join(root, CONFIG_NAME)
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        return {}


class _Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send_error(self, code, message=None, explain=None):
        # 单页应用路由回退到 index.html
        if code == 404 and self.command == "GET":
            self.path = "/index.html"
            return SimpleHTTPRequestHandler.do_GET(self)
        return super().send_error(code, message, explain)


def _serve(root: str) -> ThreadingHTTPServer:
    handler = functools.partial(_Handler, directory=root)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def main() -> None:
    payload = _read_payload()
    root = _extract(payload)
    config = _load_config(root)

    selftest = os.environ.get("F2D_SELFTEST")
    if selftest:
        report = {
            "root": root,
            "config": config,
            "files": sorted(str(p.relative_to(root)).replace("\\", "/")
                            for p in Path(root).rglob("*") if p.is_file()),
        }
        output = os.environ.get("F2D_SELFTEST_OUT")
        if output:
            with open(output, "w", encoding="utf-8") as handle:
                json.dump(report, handle, ensure_ascii=False, indent=2)
        return

    server = _serve(root)
    port = server.server_address[1]
    entry = urllib.parse.quote(config.get("entry", "index.html").lstrip("/"))
    url = f"http://127.0.0.1:{port}/{entry}"

    import webview

    mode = config.get("window_mode", "normal")
    title = config.get("name") or "桌面程序"
    options = {
        "width": int(config.get("width", 1200)),
        "height": int(config.get("height", 800)),
        "resizable": True,
    }
    if mode == "maximized":
        options["maximized"] = True
    elif mode == "fullscreen":
        options["fullscreen"] = True
    elif mode == "frameless":
        options["frameless"] = True
        options["easy_drag"] = True

    webview.create_window(title, url=url, **options)
    icon_path = os.path.join(root, ICON_NAME)
    webview.start(
        icon=icon_path if os.path.isfile(icon_path) else None,
        debug=False,
        private_mode=False,
    )


if __name__ == "__main__":
    main()
