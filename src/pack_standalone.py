"""生成完全自包含的单文件 EXE（Electron + 7-Zip SFX，无任何外部运行时依赖）。"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from ico_bmp import build_bmp_ico
from icon_patch import replace_exe_icon, set_manifest_resource, set_version_resource
from pack import (
    COMPANY_PLACEHOLDER,
    FIELD_CHARS,
    PRODUCT_PLACEHOLDER,
    WINDOW_MODES,
    patch_version_info,
)

SFX_CONFIG = """;!@Install@!UTF-8!
Title="{title}"
Progress="no"
RunProgram="electron.exe"
;!@InstallEnd@!
"""

VALID_RESIZE_MODES = {"allow", "lock_width", "lock_height", "lock_both"}


def normalize_icon(source: str | Path | None, fallback: Path) -> bytes:
    from PIL import Image
    if source and Path(source).is_file():
        try:
            with Image.open(source) as image:
                return build_bmp_ico(image.convert("RGBA"))
        except Exception:
            pass
    return build_bmp_ico(fallback)


def build_exe(
    *,
    source_dir: str | Path,
    output_path: str | Path,
    app_name: str,
    company: str,
    window_mode: str,
    width: int = 1200,
    height: int = 800,
    resizable: bool | None = None,
    resize_mode: str | None = None,
    entry: str = "index.html",
    icon_source: str | Path | None = None,
    fallback_icon: str | Path,
    electron_zip: str | Path,
    sfx_stub: str | Path,
    sevenzip_exe: str | Path,
    sevenzip_dll: str | Path,
    version_blob: str | Path,
    manifest: str | Path,
    log=lambda message: None,
) -> Path:
    source_dir = Path(source_dir)
    output_path = Path(output_path)
    if not Path(source_dir, entry).is_file():
        raise FileNotFoundError(f"前端目录中未找到 {entry}")

    resize = str(resize_mode or "").strip().lower()
    if resize not in VALID_RESIZE_MODES:
        # 兼容旧调用：resizable=False 等同于同时禁止调整宽高。
        resize = "lock_both" if resizable is False else "allow"

    config = {
        "name": app_name,
        "company": company,
        "window_mode": window_mode if window_mode in WINDOW_MODES else "normal",
        "width": int(width),
        "height": int(height),
        "resizable": resize != "lock_both",
        "resize_mode": resize,
        "entry": entry,
    }
    icon_bytes = normalize_icon(icon_source, Path(fallback_icon))

    work = Path(tempfile.mkdtemp(prefix="f2d_build_"))
    try:
        log("正在展开内置运行环境...")
        runtime = work / "runtime"
        runtime.mkdir()
        with zipfile.ZipFile(electron_zip) as archive:
            archive.extractall(runtime)

        app_dir = runtime / "resources" / "app"
        app_dir.mkdir(parents=True, exist_ok=True)
        shutil.copytree(source_dir, app_dir / "frontend", dirs_exist_ok=True)
        (app_dir / "config.json").write_text(
            json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        ico_path = work / "app.ico"
        ico_path.write_bytes(icon_bytes)
        shutil.copy2(ico_path, app_dir / "icon.ico")

        log("正在写入图标与程序信息...")
        replace_exe_icon(runtime / "electron.exe", ico_path)

        stub = work / "stub.exe"
        shutil.copy2(sfx_stub, stub)
        replace_exe_icon(stub, ico_path)
        set_version_resource(stub, Path(version_blob).read_bytes())
        set_manifest_resource(stub, Path(manifest).read_bytes())
        patched = patch_version_info(stub.read_bytes(), company or "个人", app_name)
        stub.write_bytes(patched)

        log("正在压缩单文件程序（约需 20~60 秒）...")
        tools = work / "tools"
        tools.mkdir()
        shutil.copy2(sevenzip_exe, tools / "7z.exe")
        shutil.copy2(sevenzip_dll, tools / "7z.dll")
        archive_path = work / "payload.7z"
        # Windows 下隐藏 7-Zip 控制台窗口，避免生成过程中弹出黑框
        no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= getattr(subprocess, "STARTF_USESHOWWINDOW", 0)
        startup.wShowWindow = getattr(subprocess, "SW_HIDE", 0)
        result = subprocess.run(
            [str(tools / "7z.exe"), "a", "-t7z", "-mx=1", "-y", str(archive_path), "."],
            cwd=runtime, capture_output=True, text=True, timeout=900,
            creationflags=no_window, startupinfo=startup,
        )
        if result.returncode != 0:
            raise RuntimeError(f"压缩失败：{result.stdout[-400:]} {result.stderr[-200:]}")

        log("正在写出 EXE...")
        config_bytes = SFX_CONFIG.format(title=app_name).encode("utf-8")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(stub.read_bytes() + config_bytes + archive_path.read_bytes())
        return output_path
    finally:
        shutil.rmtree(work, ignore_errors=True)
