"""Electron单文件生成器 —— 图形界面工具（圆角卡片式黑白主题）。"""
from __future__ import annotations

import ctypes
import html
import json
import os
import re
import sys
import threading
from pathlib import Path
from tkinter import filedialog, messagebox
from urllib.parse import unquote

import customtkinter as ctk
from PIL import Image

import pack_standalone

APP_TITLE = "Electron单文件生成器"
TOOL_MIN_W = 820
TOOL_MIN_H = 700
TOOL_TRANSPARENT = "#010203"
TOOL_CORNER = 16

ICON_EXTS = {".ico", ".png", ".jpg", ".jpeg", ".bmp"}
ICON_NAMES = (
    "favicon.ico", "icon.ico", "app.ico", "logo.ico",
    "favicon.png", "icon.png", "logo.png", "app.png",
    "apple-touch-icon.png", "android-chrome-192x192.png",
)
ICON_FOLDERS = ("", "public", "assets", "static", "images", "img", "resources", "src")

RESIZE_OPTIONS = ("允许调整", "禁止调整宽度", "禁止调整高度", "禁止调整宽高")
RESIZE_MODES = {
    "允许调整": "allow",
    "禁止调整宽度": "lock_width",
    "禁止调整高度": "lock_height",
    "禁止调整宽高": "lock_both",
}
RESIZE_MODE_VALUES = set(RESIZE_MODES.values())


def _local_icon(source: Path, raw: str) -> Path | None:
    """把 index.html / manifest.json 中的图标地址解析为目录内文件。"""
    value = unquote(html.unescape((raw or "").strip()))
    if not value or value.startswith(("http://", "https://", "//", "data:")):
        return None
    value = value.split("?", 1)[0].split("#", 1)[0]
    candidate = (source / value.lstrip("/\\")).resolve()
    try:
        candidate.relative_to(source.resolve())
    except ValueError:
        return None
    if candidate.is_file() and candidate.suffix.lower() in ICON_EXTS:
        return candidate
    return None


def detect_icon(source_dir: str | Path) -> Path | None:
    """从前端目录中自动识别图标：优先解析 index.html，再查常见路径。"""
    source = Path(source_dir).resolve()
    index = source / "index.html"

    if index.is_file():
        try:
            page = index.read_text(encoding="utf-8", errors="ignore")[:500_000]
        except OSError:
            page = ""
        for tag in re.findall(r"<link\b[^>]*>", page, flags=re.I):
            if not re.search(r"rel\s*=\s*['\"]?[^'\">]*\bicon\b", tag, flags=re.I):
                continue
            href = re.search(r"href\s*=\s*(['\"])(.*?)\1", tag, flags=re.I)
            if not href:
                href = re.search(r"href\s*=\s*([^\s>]+)", tag, flags=re.I)
            if not href:
                continue
            value = href.group(2) if href.lastindex == 2 else href.group(1)
            found = _local_icon(source, value)
            if found:
                return found

    for manifest in (source / "manifest.json", source / "public" / "manifest.json"):
        if not manifest.is_file():
            continue
        try:
            data = json.loads(manifest.read_text(encoding="utf-8", errors="ignore"))
        except (OSError, ValueError):
            continue
        for item in data.get("icons", []) if isinstance(data, dict) else []:
            if not isinstance(item, dict):
                continue
            found = _local_icon(source, str(item.get("src", "")))
            if found:
                return found

    for folder in ICON_FOLDERS:
        base = source / folder if folder else source
        for name in ICON_NAMES:
            candidate = base / name
            if candidate.is_file():
                return candidate

    for folder in (source, source / "public", source / "assets",
                   source / "static", source / "images", source / "img"):
        if not folder.is_dir():
            continue
        try:
            entries = sorted(folder.iterdir(), key=lambda item: item.name.lower())
        except OSError:
            continue
        for candidate in entries:
            if (candidate.is_file()
                    and candidate.suffix.lower() in ICON_EXTS
                    and any(key in candidate.stem.lower()
                            for key in ("favicon", "icon", "logo", "app"))):
                return candidate
    return None


# 颜色格式：(浅色主题, 深色主题)
ROOT_BG = ("#f4f4f4", "#0d0d0d")
CARD = ("#ffffff", "#181818")
BORDER = ("#dedede", "#2f2f2f")
FIELD = ("#f5f5f5", "#232323")
SOFT = ("#eeeeee", "#222222")
HOVER = ("#e4e4e4", "#2b2b2b")
TEXT = ("#111111", "#f2f2f2")
MUTED = ("#6d6d6d", "#9c9c9c")
ACCENT = ("#111111", "#ffffff")
ACCENT_TEXT = ("#ffffff", "#000000")
ACCENT_HOVER = ("#333333", "#d6d6d6")
SWITCH_BG = ("#cfcfcf", "#5a5a5a")

def make_fonts() -> dict:
    """字体必须在 TK 根窗口创建后初始化。"""
    return {
        "title": ctk.CTkFont(family="Microsoft YaHei UI", size=26, weight="bold"),
        "sub": ctk.CTkFont(family="Microsoft YaHei UI", size=11),
        "card": ctk.CTkFont(family="Microsoft YaHei UI", size=14, weight="bold"),
        "label": ctk.CTkFont(family="Microsoft YaHei UI", size=12),
        "hint": ctk.CTkFont(family="Microsoft YaHei UI", size=10),
        "btn": ctk.CTkFont(family="Microsoft YaHei UI", size=12, weight="bold"),
        "log": ctk.CTkFont(family="Consolas", size=11),
        "generate": ctk.CTkFont(family="Microsoft YaHei UI", size=15, weight="bold"),
        "badge": ctk.CTkFont(family="Microsoft YaHei UI", size=12, weight="bold"),
    }


def resource(relative: str) -> Path:
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return Path(base) / relative
    return Path(__file__).resolve().parent.parent / relative


class ResultDialog(ctk.CTkToplevel):
    """程序内的极简黑白无边框结果弹窗：圆角卡片，跟随主题，模态显示。"""

    def __init__(self, master, *, success: bool, heading: str, message: str,
                 result: Path | None = None, dark: bool = True):
        super().__init__(master)
        self.dark = dark
        self.result_path = result
        self._drag_x = 0
        self._drag_y = 0
        pick = lambda pair: pair[1 if dark else 0]
        card = pick(CARD)
        border = pick(BORDER)
        field = pick(FIELD)
        text = pick(TEXT)
        muted = pick(MUTED)
        accent = pick(ACCENT)
        accent_text = pick(ACCENT_TEXT)
        accent_hover = pick(ACCENT_HOVER)
        hover = pick(HOVER)

        self.title(heading)
        self.resizable(False, False)
        self.transient(master)
        self.overrideredirect(True)
        self.configure(fg_color="#010203")
        try:
            self.attributes("-transparentcolor", "#010203")
        except Exception:
            self.configure(fg_color=card)
        try:
            self.iconbitmap(str(resource("assets/tool_icon.ico")))
        except Exception:
            pass

        font_head = ctk.CTkFont(family="Microsoft YaHei UI", size=20, weight="bold")
        font_msg = ctk.CTkFont(family="Microsoft YaHei UI", size=12)
        font_path = ctk.CTkFont(family="Consolas", size=11)
        font_btn = ctk.CTkFont(family="Microsoft YaHei UI", size=12, weight="bold")
        font_mark = ctk.CTkFont(family="Segoe UI", size=30, weight="bold")
        font_title = ctk.CTkFont(family="Microsoft YaHei UI", size=12, weight="bold")
        font_close = ctk.CTkFont(family="Segoe UI", size=18)

        badge_symbol = "✓" if success else "✕"

        shell = ctk.CTkFrame(
            self, fg_color=card, corner_radius=18,
            border_width=1, border_color=border,
        )
        shell.pack(fill="both", expand=True, padx=1, pady=1)

        title_bar = ctk.CTkFrame(shell, height=44, fg_color="transparent")
        title_bar.pack(fill="x", padx=(22, 14), pady=(14, 0))
        title_bar.pack_propagate(False)
        title_bar.grid_columnconfigure(0, weight=1)
        title_bar.grid_columnconfigure(2, weight=1)
        dot = ctk.CTkLabel(title_bar, text="", width=10, height=10,
                           corner_radius=999, fg_color=accent)
        dot.grid(row=0, column=0, sticky="w", padx=(2, 0))
        title_label = ctk.CTkLabel(title_bar, text=heading, font=font_title,
                                   text_color=muted)
        title_label.grid(row=0, column=1)
        close_btn = ctk.CTkButton(
            title_bar, text="×", width=30, height=30, corner_radius=9,
            fg_color="transparent", hover_color=hover, border_width=0,
            text_color=muted, font=font_close, command=self.destroy,
        )
        close_btn.grid(row=0, column=2, sticky="e")
        for widget in (title_bar, dot, title_label):
            widget.bind("<Button-1>", self._start_drag)
            widget.bind("<B1-Motion>", self._do_drag)

        ctk.CTkFrame(shell, height=1, corner_radius=0,
                     fg_color=border).pack(fill="x", padx=22, pady=(8, 0))

        frame = ctk.CTkFrame(shell, fg_color="transparent")
        frame.pack(fill="both", expand=True, padx=30, pady=(26, 28))

        badge = ctk.CTkFrame(
            frame, width=64, height=64, corner_radius=999, fg_color=accent,
        )
        badge.pack(anchor="center")
        badge.pack_propagate(False)
        ctk.CTkLabel(badge, text=badge_symbol, fg_color="transparent",
                     text_color=accent_text, font=font_mark).pack(expand=True)

        ctk.CTkLabel(frame, text=heading, font=font_head,
                     text_color=text, justify="center").pack(
                         anchor="center", pady=(18, 8))
        ctk.CTkLabel(frame, text=message, font=font_msg, text_color=muted,
                     wraplength=430, justify="center", anchor="center").pack(
                         anchor="center")

        if result is not None:
            detail = ctk.CTkFrame(frame, fg_color=field, corner_radius=14,
                                  border_width=1, border_color=border)
            detail.pack(fill="x", pady=(22, 0))
            info = ctk.CTkFrame(detail, width=1, height=1,
                                fg_color="transparent")
            info.pack(fill="both", expand=True, padx=(18, 18), pady=(14, 14))
            size = result.stat().st_size / 1024 / 1024 if result.exists() else 0
            ctk.CTkLabel(info, text=str(result), font=font_path, text_color=text,
                         wraplength=370, justify="center", anchor="center").pack(
                             anchor="center", fill="x")
            ctk.CTkLabel(info, text=f"文件大小：{size:.1f} MB", font=font_msg,
                         text_color=muted, justify="center",
                         anchor="center").pack(anchor="center", pady=(8, 0))

        actions = ctk.CTkFrame(frame, fg_color="transparent")
        actions.pack(fill="x", pady=(24, 0))
        button_group = ctk.CTkFrame(actions, fg_color="transparent")
        button_group.pack(anchor="center")
        if result is not None:
            ctk.CTkButton(
                button_group, text="复制路径", width=112, height=40,
                corner_radius=12, fg_color="transparent",
                hover_color=accent_hover, border_width=1,
                border_color=border, text_color=text,
                font=font_btn, command=self._copy_path,
            ).pack(side="left", padx=(0, 12))
        ctk.CTkButton(
            button_group, text="知道了", width=112, height=40,
            corner_radius=12, fg_color=accent, hover_color=accent_hover,
            text_color=accent_text, font=font_btn, command=self.destroy,
        ).pack(side="left")

        self.bind("<Escape>", lambda _event: self.destroy())
        self.after(10, self._present)

    def _start_drag(self, event):
        self._drag_x = event.x_root - self.winfo_x()
        self._drag_y = event.y_root - self.winfo_y()

    def _do_drag(self, event):
        x = event.x_root - self._drag_x
        y = event.y_root - self._drag_y
        self.geometry(f"+{x}+{y}")

    def _present(self):
        self.update_idletasks()
        width = self.winfo_width()
        height = self.winfo_height()
        parent = self.master
        x = parent.winfo_rootx() + (parent.winfo_width() - width) // 2
        y = parent.winfo_rooty() + (parent.winfo_height() - height) // 2
        self.geometry(f"+{max(0, x)}+{max(0, y)}")
        self.lift()
        self.focus_force()
        self.grab_set()

    def _copy_path(self):
        if self.result_path is None:
            return
        self.clipboard_clear()
        self.clipboard_append(str(self.result_path))
        self.update()


class App:
    def __init__(self, root: ctk.CTk, dark: bool = True):
        self.root = root
        self.F = make_fonts()
        self.dark = dark
        self.preview_image = None
        blank = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
        self.blank_image = ctk.CTkImage(light_image=blank, dark_image=blank, size=(1, 1))
        self.icon_auto = False
        self.icon_manual = False
        self._setting_icon = False

        self.dir_var = ctk.StringVar()
        self.name_var = ctk.StringVar()
        self.company_var = ctk.StringVar()
        self.icon_var = ctk.StringVar()
        self.icon_var.trace_add("write", self._on_icon_changed)
        self.output_var = ctk.StringVar()
        self.mode_var = ctk.StringVar(value="普通窗口")
        self.mode_buttons = {}
        self.width_var = ctk.StringVar(value="1200")
        self.height_var = ctk.StringVar(value="800")
        self.resize_var = ctk.StringVar(value=RESIZE_OPTIONS[0])
        self.resize_buttons = {}

        root.title(APP_TITLE)
        width = 900
        height = min(940, max(700, root.winfo_screenheight() - 80))
        x = max(0, (root.winfo_screenwidth() - width) // 2)
        y = max(0, (root.winfo_screenheight() - height) // 2)
        root.geometry(f"{width}x{height}+{x}+{y}")
        root.minsize(TOOL_MIN_W, TOOL_MIN_H)
        root.resizable(True, True)
        ctk.set_appearance_mode("dark" if self.dark else "light")
        # 透明色抠掉四角，让圆角容器真正显示为圆角；顶层显示保持置顶。
        root.configure(fg_color=ROOT_BG)
        try:
            root.attributes("-transparentcolor", TOOL_TRANSPARENT)
            root.configure(fg_color=TOOL_TRANSPARENT)
        except Exception:
            root.configure(fg_color=ROOT_BG)
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        try:
            root.iconbitmap(str(resource("assets/tool_icon.ico")))
        except Exception:
            pass

        root.overrideredirect(True)
        self._maximized = False
        self._normal_geometry = None
        self._drag_x = 0
        self._drag_y = 0
        self._resize_dir = None
        self._resize_start = (0, 0)
        self._resize_geometry = (0, 0, 0, 0)

        self._build_ui()
        root.update_idletasks()
        self._enable_taskbar_icon()

    # ---------- 构建 ----------
    def _build_ui(self) -> None:
        root = self.root

        shell = ctk.CTkFrame(
            root, fg_color=ROOT_BG, corner_radius=TOOL_CORNER,
            border_width=1, border_color=BORDER,
        )
        shell.pack(fill="both", expand=True, padx=1, pady=1)
        self.shell = shell

        self._build_titlebar(shell)

        scroll = ctk.CTkScrollableFrame(
            shell, fg_color="transparent", corner_radius=0,
            scrollbar_fg_color="transparent", scrollbar_button_color=BORDER,
            scrollbar_button_hover_color=MUTED,
        )
        scroll.pack(fill="both", expand=True, padx=18, pady=(10, 6))
        scroll.grid_columnconfigure(0, weight=1)

        # 1 前端目录
        body1 = self._card(scroll, 1, "选择前端目录", "必须包含 index.html")
        self._form_row(body1, "前端目录", self.dir_var, "选择目录", self._choose_dir)
        self.dir_status = ctk.CTkLabel(
            body1, text="请选择包含 index.html 的目录",
            font=self.F["hint"], text_color=MUTED, anchor="w",
        )
        self.dir_status.pack(anchor="w", pady=(6, 0), padx=(86, 0))

        # 2 程序信息
        body2 = self._card(scroll, 2, "设置程序信息", "窗口参数可自定义")
        icon_row = self._form_row(body2, "程序图标", self.icon_var, "选择图标", self._choose_icon)
        self.preview_label = ctk.CTkLabel(
            icon_row, text="默认", width=58, height=34, corner_radius=8,
            fg_color=SOFT, text_color=MUTED, font=self.F["hint"],
        )
        self.preview_label.pack(side="left", padx=(8, 0))
        self.icon_hint = ctk.CTkLabel(
            body2, text="选择前端目录时自动识别图标，留空使用默认图标",
            font=self.F["hint"], text_color=MUTED, anchor="w",
        )
        self.icon_hint.pack(anchor="w", pady=(6, 0), padx=(86, 0))

        self._form_row(body2, "程序名称", self.name_var)
        self._form_row(body2, "公司名称", self.company_var)

        mode_row = ctk.CTkFrame(body2, fg_color="transparent")
        mode_row.pack(fill="x", pady=5)
        ctk.CTkLabel(mode_row, text="窗口模式", width=76, anchor="w",
                     font=self.F["label"], text_color=TEXT).pack(side="left")
        for text in ("普通窗口", "最大化", "全屏", "无边框"):
            button = ctk.CTkButton(
                mode_row, text=text, width=92, height=34, corner_radius=12,
                fg_color=SOFT, hover_color=HOVER, border_width=1,
                border_color=BORDER, text_color=TEXT, font=self.F["label"],
                command=lambda value=text: self._set_mode(value),
            )
            button.pack(side="left", padx=(6, 0))
            self.mode_buttons[text] = button
        self._set_mode(self.mode_var.get())

        size_row = ctk.CTkFrame(body2, fg_color="transparent")
        size_row.pack(fill="x", pady=5)
        ctk.CTkLabel(size_row, text="窗口大小", width=76, anchor="w",
                     font=self.F["label"], text_color=TEXT).pack(side="left")
        entry_options = dict(
            width=86, height=34, corner_radius=8, fg_color=FIELD,
            border_color=BORDER, text_color=TEXT, font=self.F["label"],
        )
        ctk.CTkEntry(size_row, textvariable=self.width_var, **entry_options).pack(
            side="left", padx=(6, 0))
        ctk.CTkLabel(size_row, text="×", width=18, anchor="center",
                     font=self.F["label"], text_color=MUTED).pack(side="left", padx=(4, 0))
        ctk.CTkEntry(size_row, textvariable=self.height_var, **entry_options).pack(
            side="left", padx=(4, 0))
        ctk.CTkLabel(size_row, text="像素（320 × 240 起）", font=self.F["hint"],
                     text_color=MUTED).pack(side="left", padx=(10, 0))

        resize_row = ctk.CTkFrame(body2, fg_color="transparent")
        resize_row.pack(fill="x", pady=5)
        ctk.CTkLabel(resize_row, text="窗口调整", width=76, anchor="w",
                     font=self.F["label"], text_color=TEXT).pack(side="left")
        resize_widths = {"允许调整": 84, "禁止调整宽度": 112,
                         "禁止调整高度": 112, "禁止调整宽高": 112}
        for text in RESIZE_OPTIONS:
            button = ctk.CTkButton(
                resize_row, text=text, width=resize_widths[text], height=34,
                corner_radius=12, fg_color=SOFT, hover_color=HOVER,
                border_width=1, border_color=BORDER, text_color=TEXT,
                font=self.F["label"],
                command=lambda value=text: self._set_resize(value),
            )
            button.pack(side="left", padx=(6, 0))
            self.resize_buttons[text] = button
        self._set_resize(self.resize_var.get())
        ctk.CTkLabel(resize_row, text="按选项限制拖拽边框", font=self.F["hint"],
                     text_color=MUTED).pack(side="left", padx=(12, 0))

        # 3 保存位置
        body3 = self._card(scroll, 3, "设置保存位置")
        self._form_row(body3, "输出文件", self.output_var, "浏览...", self._choose_output)

        # 生成按钮
        self.generate_btn = ctk.CTkButton(
            scroll, text="生成可执行程序", height=52, corner_radius=12,
            fg_color=ACCENT, text_color=ACCENT_TEXT, hover_color=ACCENT_HOVER,
            font=self.F["generate"],
            command=self._on_generate,
        )
        self.generate_btn.pack(fill="x", pady=(2, 10))

        self.progress = ctk.CTkProgressBar(
            scroll, height=4, corner_radius=2, fg_color=SOFT,
            progress_color=ACCENT, mode="indeterminate",
        )

        # 日志
        log_card = ctk.CTkFrame(scroll, corner_radius=14, border_width=1,
                                border_color=BORDER, fg_color=CARD)
        log_card.pack(fill="x", pady=(0, 6))
        ctk.CTkLabel(log_card, text="生成日志", font=self.F["card"],
                     text_color=TEXT).pack(anchor="w", padx=18, pady=(14, 8))
        self.log = ctk.CTkTextbox(
            log_card, height=72, corner_radius=10, fg_color=FIELD,
            text_color=TEXT, font=self.F["log"], border_width=1, border_color=BORDER,
        )
        self.log.pack(fill="x", padx=18, pady=(0, 16))
        self.log.configure(state="disabled")

        ctk.CTkLabel(
            shell, text="生成的程序为绿色单文件，内置运行环境，可直接双击运行，无需任何外部依赖",
            font=self.F["hint"], text_color=MUTED,
        ).pack(pady=(0, 14))

        self._build_resize_handles(root)

    def _build_titlebar(self, root):
        # 标题栏透明，让外层圆角容器的四角真正显示为圆角
        bar = ctk.CTkFrame(root, height=52, corner_radius=0, fg_color="transparent")
        bar.pack(fill="x", side="top", padx=(4, 4))
        bar.pack_propagate(False)
        self.title_bar = bar

        icon_image = ctk.CTkImage(
            light_image=Image.open(resource("assets/tool_icon.png")),
            dark_image=Image.open(resource("assets/tool_icon.png")),
            size=(26, 26),
        )
        icon_label = ctk.CTkLabel(bar, text="", image=icon_image)
        icon_label.pack(side="left", padx=(18, 10))
        title_label = ctk.CTkLabel(bar, text=APP_TITLE, font=self.F["card"],
                                   text_color=TEXT)
        title_label.pack(side="left")
        sub_label = ctk.CTkLabel(bar, text="静态前端 → 绿色桌面程序",
                                 font=self.F["hint"], text_color=MUTED)
        sub_label.pack(side="left", padx=(12, 0))

        for widget in (bar, icon_label, title_label, sub_label):
            widget.bind("<Button-1>", self._start_move)
            widget.bind("<B1-Motion>", self._do_move)
            widget.bind("<Double-Button-1>", lambda _: self._toggle_maximize())

        def control(text, command, width=38):
            return ctk.CTkButton(
                bar, text=text, width=width, height=30, corner_radius=8,
                fg_color="transparent", hover_color=HOVER, border_width=0,
                text_color=TEXT, font=self.F["card"], command=command,
            )

        close_btn = control("×", self.root.destroy)
        close_btn.pack(side="right", padx=(0, 14))
        self.max_btn = control("□", self._toggle_maximize)
        self.max_btn.pack(side="right", padx=(2, 0))
        min_btn = control("—", self.root.iconify)
        min_btn.pack(side="right", padx=(2, 0))
        self.theme_btn = ctk.CTkButton(
            bar, text=self._theme_text(), width=104, height=30,
            corner_radius=15, fg_color=SOFT, hover_color=HOVER,
            border_width=1, border_color=BORDER, text_color=TEXT,
            font=self.F["hint"], command=self._toggle_theme,
        )
        self.theme_btn.pack(side="right", padx=(0, 10))

        ctk.CTkFrame(root, height=1, corner_radius=0, fg_color=BORDER).pack(
            fill="x", side="top")

    def _start_move(self, event):
        if self._maximized:
            return
        self._drag_x = event.x_root - self.root.winfo_x()
        self._drag_y = event.y_root - self.root.winfo_y()

    def _do_move(self, event):
        if self._maximized:
            return
        x = event.x_root - self._drag_x
        y = event.y_root - self._drag_y
        self.root.geometry(f"+{x}+{y}")

    def _toggle_maximize(self):
        if self._maximized:
            self.root.geometry(self._normal_geometry)
            self._maximized = False
            self.max_btn.configure(text="□")
        else:
            self._normal_geometry = self.root.geometry()
            width = self.root.winfo_screenwidth()
            height = self.root.winfo_screenheight()
            self.root.geometry(f"{width}x{height}+0+0")
            self._maximized = True
            self.max_btn.configure(text="❐")

    def _enable_taskbar_icon(self):
        try:
            user32 = ctypes.windll.user32
            hwnd = user32.GetParent(self.root.winfo_id())
            if not hwnd:
                hwnd = int(self.root.frame(), 16)
            style = user32.GetWindowLongW(hwnd, -20)
            # overrideredirect 会带 WS_EX_TOOLWINDOW，必须清掉才会出现在任务栏。
            style = (style | 0x00040000) & ~0x00000080
            user32.SetWindowLongW(hwnd, -20, style)

            # 显式设置窗口大/小图标，避免任务栏沿用旧图标缓存。
            user32.LoadImageW.argtypes = [
                wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT,
                ctypes.c_int, ctypes.c_int, wintypes.UINT,
            ]
            user32.LoadImageW.restype = wintypes.HANDLE
            user32.SendMessageW.argtypes = [
                wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
            ]
            icon_path = str(resource("assets/tool_icon.ico"))
            for size, icon_index in ((32, 1), (16, 0)):
                icon = user32.LoadImageW(None, icon_path, 1, size, size, 0x10)
                if icon:
                    user32.SendMessageW(hwnd, 0x0080, icon_index, icon)
        except Exception:
            pass

    def _build_resize_handles(self, root):
        """为无边框窗口添加八向缩放手柄。"""
        self._resize_handles = []
        edge = 5
        corner = 11
        specs = (
            ("top", "sb_v_double_arrow", 0, edge,
             dict(x=0, y=0, relwidth=1)),
            ("bottom", "sb_v_double_arrow", 0, edge,
             dict(x=0, rely=1, y=-edge, relwidth=1)),
            ("left", "sb_h_double_arrow", edge, 0,
             dict(x=0, y=0, relheight=1)),
            ("right", "sb_h_double_arrow", edge, 0,
             dict(relx=1, x=-edge, y=0, relheight=1)),
            ("top_left", "sizing", corner, corner,
             dict(x=0, y=0)),
            ("top_right", "sizing", corner, corner,
             dict(relx=1, x=-corner, y=0)),
            ("bottom_left", "sizing", corner, corner,
             dict(x=0, rely=1, y=-corner)),
            ("bottom_right", "sizing", corner, corner,
             dict(relx=1, x=-corner, rely=1, y=-corner)),
        )
        for direction, cursor, handle_w, handle_h, place_kwargs in specs:
            handle = ctk.CTkFrame(
                root, width=handle_w, height=handle_h, fg_color="transparent",
            )
            handle.place(**place_kwargs)
            try:
                handle.configure(cursor=cursor)
            except Exception:
                pass
            handle.bind(
                "<Button-1>",
                lambda event, value=direction: self._start_resize(event, value),
            )
            handle.bind("<B1-Motion>", self._do_resize)
            handle.bind("<ButtonRelease-1>", self._end_resize)
            handle.bind(
                "<Enter>",
                lambda event, value=cursor: self._set_resize_cursor(value),
            )
            handle.bind("<Leave>", lambda event: self._set_resize_cursor(""))
            handle.lift()
            self._resize_handles.append(handle)

    def _set_resize_cursor(self, cursor: str):
        try:
            self.root.configure(cursor=cursor)
        except Exception:
            pass

    def _start_resize(self, event, direction: str):
        if self._maximized:
            return
        self._resize_dir = direction
        self._resize_start = (event.x_root, event.y_root)
        self._resize_geometry = (
            self.root.winfo_x(), self.root.winfo_y(),
            self.root.winfo_width(), self.root.winfo_height(),
        )

    def _do_resize(self, event):
        direction = self._resize_dir
        if not direction:
            return
        x, y, width, height = self._resize_geometry
        dx = event.x_root - self._resize_start[0]
        dy = event.y_root - self._resize_start[1]

        if "left" in direction:
            new_x = x + dx
            new_w = width - dx
            if new_w >= TOOL_MIN_W:
                x, width = new_x, new_w
            else:
                x = x + (width - TOOL_MIN_W)
                width = TOOL_MIN_W
        if "right" in direction:
            width = max(TOOL_MIN_W, width + dx)
        if "top" in direction:
            new_y = y + dy
            new_h = height - dy
            if new_h >= TOOL_MIN_H:
                y, height = new_y, new_h
            else:
                y = y + (height - TOOL_MIN_H)
                height = TOOL_MIN_H
        if "bottom" in direction:
            height = max(TOOL_MIN_H, height + dy)

        self.root.geometry(f"{int(width)}x{int(height)}+{int(x)}+{int(y)}")

    def _end_resize(self, event=None):
        self._resize_dir = None
        self._set_resize_cursor("")

    def _card(self, parent, number: int, title: str, hint: str | None = None):
        card = ctk.CTkFrame(parent, corner_radius=14, border_width=1,
                            border_color=BORDER, fg_color=CARD)
        card.pack(fill="x", pady=(0, 10))
        header = ctk.CTkFrame(card, fg_color="transparent")
        header.pack(fill="x", padx=18, pady=(14, 4))
        badge = ctk.CTkLabel(
            header, text=str(number), width=26, height=26, corner_radius=13,
            fg_color=ACCENT, text_color=ACCENT_TEXT,
            font=self.F["badge"],
        )
        badge.pack(side="left")
        ctk.CTkLabel(header, text=title, font=self.F["card"],
                     text_color=TEXT).pack(side="left", padx=(10, 0))
        if hint:
            ctk.CTkLabel(header, text=hint, font=self.F["hint"],
                         text_color=MUTED).pack(side="right")
        body = ctk.CTkFrame(card, fg_color="transparent")
        body.pack(fill="x", padx=18, pady=(4, 12))
        return body

    def _form_row(self, parent, label, variable, button_text=None, command=None):
        row = ctk.CTkFrame(parent, fg_color="transparent")
        row.pack(fill="x", pady=5)
        ctk.CTkLabel(row, text=label, width=76, anchor="w",
                     font=self.F["label"], text_color=TEXT).pack(side="left")
        ctk.CTkEntry(
            row, textvariable=variable, height=34, corner_radius=8,
            fg_color=FIELD, border_color=BORDER, text_color=TEXT,
            font=self.F["label"],
        ).pack(side="left", fill="x", expand=True, padx=(6, 0))
        if button_text:
            ctk.CTkButton(
                row, text=button_text, width=88, height=34, corner_radius=8,
                fg_color=SOFT, hover_color=HOVER, border_width=1,
                border_color=BORDER, text_color=TEXT, font=self.F["btn"],
                command=command,
            ).pack(side="left", padx=(8, 0))
        return row

    # ---------- 主题 ----------
    def _theme_text(self):
        return "☀ 浅色主题" if self.dark else "☾ 深色主题"

    def _toggle_theme(self):
        self.dark = not self.dark
        ctk.set_appearance_mode("dark" if self.dark else "light")
        self.theme_btn.configure(text=self._theme_text())

    def _set_mode(self, mode: str):
        self.mode_var.set(mode)
        for text, button in self.mode_buttons.items():
            selected = text == mode
            button.configure(
                fg_color=ACCENT if selected else SOFT,
                hover_color=ACCENT_HOVER if selected else HOVER,
                text_color=ACCENT_TEXT if selected else TEXT,
                border_width=0 if selected else 1,
                border_color=BORDER,
            )

    def _set_resize(self, option: str):
        if option not in RESIZE_OPTIONS:
            option = RESIZE_OPTIONS[0]
        self.resize_var.set(option)
        for text, button in self.resize_buttons.items():
            selected = text == option
            button.configure(
                fg_color=ACCENT if selected else SOFT,
                hover_color=ACCENT_HOVER if selected else HOVER,
                text_color=ACCENT_TEXT if selected else TEXT,
                border_width=0 if selected else 1,
                border_color=BORDER,
            )

    # ---------- 文件选择 ----------
    def _choose_dir(self):
        path = filedialog.askdirectory(title="请选择包含 index.html 的目录")
        if not path:
            return
        self.dir_var.set(path)
        name = Path(path).name or "我的桌面程序"
        if not self.name_var.get().strip():
            self.name_var.set(name)
        if not self.output_var.get().strip():
            self.output_var.set(str(Path(path).parent / f"{name}.exe"))
        if not self.icon_manual or self.icon_auto:
            found = detect_icon(path)
            self._set_icon_value(found, auto=True)
        self._refresh_dir_status()

    def _refresh_dir_status(self):
        path = self.dir_var.get().strip()
        ok = bool(path) and Path(path, "index.html").is_file()
        self.dir_status.configure(
            text="✓ 已找到 index.html" if ok else "✗ 目录中未找到 index.html，请重新选择"
        )

    def _on_icon_changed(self, *_):
        if self._setting_icon:
            return
        self.icon_auto = False
        self.icon_manual = True
        self._set_icon_preview(self.icon_var.get().strip())
        if hasattr(self, "icon_hint"):
            self.icon_hint.configure(text="已使用手动设置的图标")

    def _set_icon_value(self, path: str | Path | None, *, auto: bool):
        self._setting_icon = True
        try:
            self.icon_var.set(str(path) if path else "")
        finally:
            self._setting_icon = False
        self.icon_auto = auto
        self.icon_manual = not auto
        self._set_icon_preview(path)
        if hasattr(self, "icon_hint"):
            if auto and path:
                self.icon_hint.configure(text=f"✓ 已自动识别图标：{Path(path).name}")
            elif auto:
                self.icon_hint.configure(text="未发现图标文件，将使用默认图标")
            else:
                self.icon_hint.configure(text="已选择图标")

    def _set_icon_preview(self, path: str | Path | None):
        if not path:
            self.preview_image = None
            self.preview_label.configure(image=self.blank_image, text="默认")
            return
        try:
            image = Image.open(path).convert("RGBA")
            ratio = min(52 / image.width, 30 / image.height)
            size = (max(1, int(image.width * ratio)), max(1, int(image.height * ratio)))
            self.preview_image = ctk.CTkImage(light_image=image, dark_image=image, size=size)
            self.preview_label.configure(image=self.preview_image, text="")
        except Exception:
            self.preview_image = None
            self.preview_label.configure(image=self.blank_image, text="预览失败")

    def _choose_icon(self):
        path = filedialog.askopenfilename(
            title="选择程序图标",
            filetypes=[("图标或图片", "*.ico *.png *.jpg *.jpeg *.bmp"), ("所有文件", "*.*")],
        )
        if not path:
            return
        self._set_icon_value(path, auto=False)

    def _choose_output(self):
        name = self.name_var.get().strip() or "我的桌面程序"
        path = filedialog.asksaveasfilename(
            title="保存可执行程序到", defaultextension=".exe",
            initialfile=name + ".exe", filetypes=[("可执行程序", "*.exe")],
        )
        if path:
            self.output_var.set(path)

    # ---------- 日志与生成 ----------
    def _append_log(self, message: str):
        self.log.configure(state="normal")
        self.log.insert("end", message + "\n")
        self.log.see("end")
        self.log.configure(state="disabled")

    def _log(self, message: str):
        self.root.after(0, self._append_log, message)

    def _on_generate(self):
        source = self.dir_var.get().strip()
        name = self.name_var.get().strip() or "我的桌面程序"
        output = self.output_var.get().strip()
        modes = {"普通窗口": "normal", "最大化": "maximized",
                 "全屏": "fullscreen", "无边框": "frameless"}

        if not source or not Path(source, "index.html").is_file():
            messagebox.showwarning(APP_TITLE, "请先选择一个包含 index.html 的前端目录。")
            return
        if not output:
            output = str(Path(source).parent / f"{name}.exe")
        if not output.lower().endswith(".exe"):
            output += ".exe"
        self.output_var.set(output)
        try:
            width = int(self.width_var.get().strip())
            height = int(self.height_var.get().strip())
        except ValueError:
            messagebox.showwarning(APP_TITLE, "窗口宽高必须是整数。")
            return
        width = max(320, min(3840, width))
        height = max(240, min(2160, height))
        self.width_var.set(str(width))
        self.height_var.set(str(height))

        self.log.configure(state="normal")
        self.log.delete("1.0", "end")
        self.log.configure(state="disabled")
        self.generate_btn.configure(state="disabled", text="正在生成，请稍候...")
        self.progress.pack(fill="x", pady=(0, 10))
        self.progress.start()
        resize_mode = RESIZE_MODES.get(self.resize_var.get(), "allow")
        threading.Thread(
            target=self._generate_worker,
            args=(source, output, name, modes[self.mode_var.get()],
                  width, height, resize_mode),
            daemon=True,
        ).start()

    def _generate_worker(self, source, output, name, mode, width, height, resize_mode):
        try:
            self._log("开始打包（内置运行环境，无需任何外部依赖）...")
            result = pack_standalone.build_exe(
                fallback_icon=resource("assets/default_icon.ico"),
                source_dir=source,
                output_path=output,
                app_name=name,
                company=self.company_var.get().strip(),
                window_mode=mode,
                width=width,
                height=height,
                resize_mode=resize_mode,
                icon_source=self.icon_var.get().strip() or None,
                electron_zip=resource("templates/electron_app.zip"),
                sfx_stub=resource("templates/7zSD.sfx"),
                sevenzip_exe=resource("templates/tools/7z.exe"),
                sevenzip_dll=resource("templates/tools/7z.dll"),
                version_blob=resource("templates/version_blob.bin"),
                manifest=resource("templates/manifest.bin"),
                log=self._log,
            )
            self._log("✓ 图标、窗口参数、公司信息已写入")
            self._log(f"✓ 生成完成：{result}")
            self._log(f"✓ 文件大小：{result.stat().st_size / 1024 / 1024:.1f} MB")
            self.root.after(0, lambda: self._show_result(
                success=True,
                heading="生成完成",
                message="可执行程序已生成，双击即可运行，无需安装任何依赖。",
                result=result,
            ))
        except Exception as exc:
            self._log(f"✗ 生成失败：{exc}")
            self.root.after(0, lambda: self._show_result(
                success=False,
                heading="生成失败",
                message=str(exc),
            ))
        finally:
            self.root.after(0, self._restore)

    def _restore(self):
        self.progress.stop()
        self.progress.pack_forget()
        self.generate_btn.configure(state="normal", text="生成可执行程序")

    def _show_result(self, *, success: bool, heading: str, message: str,
                     result: Path | None = None):
        """在工具窗口内弹出结果卡片。"""
        try:
            ResultDialog(
                self.root, success=success, heading=heading,
                message=message, result=result, dark=self.dark,
            )
        except Exception:
            if success:
                messagebox.showinfo(APP_TITLE, message)
            else:
                messagebox.showerror(APP_TITLE, message)


def main():
    if os.environ.get("F2D_SELFTEST"):
        source = Path(os.environ["F2D_SELFTEST_SRC"])
        output = Path(os.environ["F2D_SELFTEST_OUT"])
        width = int(os.environ.get("F2D_SELFTEST_WIDTH", "1200"))
        height = int(os.environ.get("F2D_SELFTEST_HEIGHT", "800"))
        resize_mode = os.environ.get("F2D_SELFTEST_RESIZE_MODE", "").strip().lower()
        if resize_mode not in RESIZE_MODE_VALUES:
            resize_mode = "lock_both" if os.environ.get(
                "F2D_SELFTEST_RESIZABLE", "1") == "0" else "allow"
        pack_standalone.build_exe(
            fallback_icon=resource("assets/default_icon.ico"),
            source_dir=source,
            output_path=output,
            app_name="自检程序",
            company="自检公司",
            window_mode="normal",
            width=width,
            height=height,
            resize_mode=resize_mode,
            electron_zip=resource("templates/electron_app.zip"),
            sfx_stub=resource("templates/7zSD.sfx"),
            sevenzip_exe=resource("templates/tools/7z.exe"),
            sevenzip_dll=resource("templates/tools/7z.dll"),
            version_blob=resource("templates/version_blob.bin"),
            manifest=resource("templates/manifest.bin"),
            log=print,
        )
        return
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
            "F2D.ElectronSingleFileBuilder.Tool.20261204"
        )
    except Exception:
        pass
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except Exception:
        pass
    light = os.environ.get("F2D_LIGHT") == "1"
    ctk.set_appearance_mode("light" if light else "dark")
    root = ctk.CTk()
    App(root, dark=not light)
    root.mainloop()


if __name__ == "__main__":
    main()
