//! 首次启动解压阶段显示的启动画面（纯 Win32 GDI 实现，不引入额外依赖）

use std::ffi::c_void;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr;
use std::time::{Duration, Instant};

type HWND = *mut c_void;
type HDC = *mut c_void;
type HINSTANCE = *mut c_void;
type HICON = *mut c_void;
type HBRUSH = *mut c_void;
type HFONT = *mut c_void;
type HRGN = *mut c_void;
type HMENU = *mut c_void;
type WPARAM = usize;
type LPARAM = isize;
type LRESULT = isize;

const WM_PAINT: u32 = 0x000F;
const WM_CLOSE: u32 = 0x0010;
const WM_ERASEBKGND: u32 = 0x0014;

const WS_POPUP: u32 = 0x8000_0000;
const WS_EX_TOPMOST: u32 = 0x0000_0008;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const CS_DROPSHADOW: u32 = 0x0002_0000;
const SW_SHOW: i32 = 5;
const PM_REMOVE: u32 = 0x0001;
const SM_CXSCREEN: i32 = 0;
const SM_CYSCREEN: i32 = 1;

const DT_LEFT: u32 = 0x0000;
const DT_RIGHT: u32 = 0x0002;
const DT_VCENTER: u32 = 0x0004;
const DT_SINGLELINE: u32 = 0x0020;
const DT_END_ELLIPSIS: u32 = 0x8000;
const DT_NOPREFIX: u32 = 0x0800;

const TRANSPARENT: i32 = 1;
const SRCCOPY: u32 = 0x00CC_0020;
const DI_NORMAL: u32 = 0x0003;
const IDI_APPLICATION: usize = 32512;
const IDC_ARROW: usize = 32512;

const WIDTH: i32 = 460;
const HEIGHT: i32 = 168;
const CORNER_RADIUS: i32 = 9;
const ICON_SIZE: i32 = 48;

const COLOR_BG: u32 = rgb(255, 255, 255);
const COLOR_TITLE: u32 = rgb(17, 24, 39);
const COLOR_SUB: u32 = rgb(107, 114, 128);
const COLOR_PERCENT: u32 = rgb(55, 65, 81);
const COLOR_TRACK: u32 = rgb(229, 231, 235);
const COLOR_FILL: u32 = rgb(37, 99, 235);

const fn rgb(r: u32, g: u32, b: u32) -> u32 {
    r | (g << 8) | (b << 16)
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
struct Msg {
    hwnd: HWND,
    message: u32,
    w_param: WPARAM,
    l_param: LPARAM,
    time: u32,
    pt_x: i32,
    pt_y: i32,
}

#[repr(C)]
struct PaintStruct {
    hdc: HDC,
    f_erase: i32,
    rc_paint: Rect,
    f_restore: i32,
    f_inc_update: i32,
    rg_n_redraw: u32,
    rg_redraw: [Rect; 32],
}

#[repr(C)]
struct WndClassExW {
    cb_size: u32,
    style: u32,
    lpfn_wnd_proc: Option<unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT>,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: HINSTANCE,
    h_icon: HICON,
    h_cursor: HICON,
    h_br_background: HBRUSH,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
    h_icon_sm: HICON,
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassExW(wc: *const WndClassExW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: HWND,
        menu: HMENU,
        instance: HINSTANCE,
        param: *mut c_void,
    ) -> HWND;
    fn ShowWindow(hwnd: HWND, cmd: i32) -> i32;
    fn UpdateWindow(hwnd: HWND) -> i32;
    fn DestroyWindow(hwnd: HWND) -> i32;
    fn IsWindow(hwnd: HWND) -> i32;
    fn InvalidateRect(hwnd: HWND, rect: *const Rect, erase: i32) -> i32;
    fn PeekMessageW(msg: *mut Msg, hwnd: HWND, min: u32, max: u32, remove: u32) -> i32;
    fn TranslateMessage(msg: *const Msg) -> i32;
    fn DispatchMessageW(msg: *const Msg) -> LRESULT;
    fn DefWindowProcW(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT;
    fn BeginPaint(hwnd: HWND, ps: *mut PaintStruct) -> HDC;
    fn EndPaint(hwnd: HWND, ps: *const PaintStruct) -> i32;
    fn FillRect(hdc: HDC, rect: *const Rect, brush: HBRUSH) -> i32;
    fn DrawTextW(hdc: HDC, text: *const u16, count: i32, rect: *mut Rect, format: u32) -> i32;
    fn SetWindowRgn(hwnd: HWND, rgn: HRGN, redraw: i32) -> i32;
    fn GetSystemMetrics(index: i32) -> i32;
    fn LoadCursorW(instance: HINSTANCE, name: *const u16) -> HICON;
    fn LoadIconW(instance: HINSTANCE, name: *const u16) -> HICON;
    fn DestroyIcon(icon: HICON) -> i32;
    fn DrawIconEx(
        hdc: HDC,
        x: i32,
        y: i32,
        icon: HICON,
        cx: i32,
        cy: i32,
        step: u32,
        brush: HBRUSH,
        flags: u32,
    ) -> i32;
    fn EnumWindows(
        callback: Option<unsafe extern "system" fn(HWND, LPARAM) -> i32>,
        lparam: LPARAM,
    ) -> i32;
    fn GetWindowThreadProcessId(hwnd: HWND, pid: *mut u32) -> u32;
    fn IsWindowVisible(hwnd: HWND) -> i32;
    fn GetWindowRect(hwnd: HWND, rect: *mut Rect) -> i32;
    fn GetClientRect(hwnd: HWND, rect: *mut Rect) -> i32;
    fn SetBkMode(hdc: HDC, mode: i32) -> i32;
    fn SetTextColor(hdc: HDC, color: u32) -> u32;
    fn SaveDC(hdc: HDC) -> i32;
    fn RestoreDC(hdc: HDC, saved: i32) -> i32;
    fn SelectClipRgn(hdc: HDC, rgn: HRGN) -> i32;
}

#[link(name = "gdi32")]
extern "system" {
    fn CreateSolidBrush(color: u32) -> HBRUSH;
    fn CreateFontW(
        height: i32,
        width: i32,
        escapement: i32,
        orientation: i32,
        weight: i32,
        italic: u32,
        underline: u32,
        strikeout: u32,
        charset: u32,
        out_precision: u32,
        clip_precision: u32,
        quality: u32,
        pitch: u32,
        face: *const u16,
    ) -> HFONT;
    fn SelectObject(hdc: HDC, obj: *mut c_void) -> *mut c_void;
    fn DeleteObject(obj: *mut c_void) -> i32;
    fn CreateRoundRectRgn(x1: i32, y1: i32, x2: i32, y2: i32, cx: i32, cy: i32) -> HRGN;
    fn CreateCompatibleDC(hdc: HDC) -> HDC;
    fn CreateCompatibleBitmap(hdc: HDC, width: i32, height: i32) -> *mut c_void;
    fn BitBlt(
        dst: HDC,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        src: HDC,
        sx: i32,
        sy: i32,
        rop: u32,
    ) -> i32;
    fn DeleteDC(hdc: HDC) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    fn ExtractIconW(instance: HINSTANCE, file: *const u16, index: u32) -> HICON;
    /// 按指定尺寸从文件提取图标（低 16 位为大图标尺寸），避免默认 32px 图标被拉伸模糊
    fn SHDefExtractIconW(
        file: *const u16,
        index: i32,
        flags: u32,
        large: *mut HICON,
        small: *mut HICON,
        size: u32,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> HINSTANCE;
}

static mut STATE: *mut Splash = ptr::null_mut();

fn wide(text: &str) -> Vec<u16> {
    std::ffi::OsStr::new(text)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

pub struct Splash {
    hwnd: HWND,
    title: Vec<u16>,
    program: Vec<u16>,
    stage: Vec<u16>,
    icon: HICON,
    icon_owned: bool,
    progress: f32,
    last_redraw: Instant,
    font_title: HFONT,
    font_program: HFONT,
    font_small: HFONT,
}

extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_ERASEBKGND => 1,
            WM_PAINT => {
                let mut ps: PaintStruct = std::mem::zeroed();
                let hdc = BeginPaint(hwnd, &mut ps);
                let state = STATE;
                if !hdc.is_null() && !state.is_null() {
                    (&*state).paint(hdc);
                }
                EndPaint(hwnd, &ps);
                0
            }
            // 启动画面不允许被关闭
            WM_CLOSE => 0,
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

impl Splash {
    /// 显示启动画面。`program` 为程序名（一般是 exe 文件名）。
    pub fn show(exe: &Path, program: &str) -> Option<Box<Splash>> {
        unsafe {
            let instance = GetModuleHandleW(ptr::null());
            let class_name = wide("SingleFileLauncherSplash");
            let wc = WndClassExW {
                cb_size: std::mem::size_of::<WndClassExW>() as u32,
                style: CS_DROPSHADOW,
                lpfn_wnd_proc: Some(wnd_proc),
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance: instance,
                h_icon: ptr::null_mut(),
                h_cursor: LoadCursorW(ptr::null_mut(), IDC_ARROW as *const u16),
                h_br_background: ptr::null_mut(),
                lpsz_menu_name: ptr::null(),
                lpsz_class_name: class_name.as_ptr(),
                h_icon_sm: ptr::null_mut(),
            };
            let _ = RegisterClassExW(&wc);

            let x = (GetSystemMetrics(SM_CXSCREEN) - WIDTH) / 2;
            let y = (GetSystemMetrics(SM_CYSCREEN) - HEIGHT) / 2;

            let window_name = wide("");
            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class_name.as_ptr(),
                window_name.as_ptr(),
                WS_POPUP,
                x,
                y,
                WIDTH,
                HEIGHT,
                ptr::null_mut(),
                ptr::null_mut(),
                instance,
                ptr::null_mut(),
            );
            if hwnd.is_null() {
                return None;
            }

            let region = CreateRoundRectRgn(
                0,
                0,
                WIDTH + 1,
                HEIGHT + 1,
                CORNER_RADIUS * 2,
                CORNER_RADIUS * 2,
            );
            if !region.is_null() {
                SetWindowRgn(hwnd, region, 1);
            }

            let face = wide("Microsoft YaHei UI");
            let font_title = CreateFontW(
                -22, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 5, 0, face.as_ptr(),
            );
            let font_program = CreateFontW(
                -14, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, face.as_ptr(),
            );
            let font_small = CreateFontW(
                -13, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, face.as_ptr(),
            );

            // 从 exe 自身资源中提取图标：优先按绘制尺寸精确取图（48px 高清），
            // 失败时依次退回 ExtractIconW 与系统默认图标
            let exe_wide = wide(&exe.to_string_lossy());
            let mut hd_icon: HICON = ptr::null_mut();
            let icon_size = (ICON_SIZE as u32) | ((ICON_SIZE as u32) << 16);
            let hr = SHDefExtractIconW(
                exe_wide.as_ptr(),
                0,
                0,
                &mut hd_icon,
                ptr::null_mut(),
                icon_size,
            );
            let (icon, icon_owned) = if hr >= 0 && !hd_icon.is_null() {
                (hd_icon, true)
            } else {
                let fallback = ExtractIconW(ptr::null_mut(), exe_wide.as_ptr(), 0);
                if !fallback.is_null() && fallback != 1 as HICON {
                    (fallback, true)
                } else {
                    (LoadIconW(ptr::null_mut(), IDI_APPLICATION as *const u16), false)
                }
            };

            let mut splash = Box::new(Splash {
                hwnd,
                title: wide("正在启动"),
                program: wide(program),
                stage: wide("首次启动，正在解压运行文件…"),
                icon,
                icon_owned,
                progress: 0.0,
                last_redraw: Instant::now(),
                font_title,
                font_program,
                font_small,
            });

            STATE = &mut *splash as *mut Splash;
            ShowWindow(hwnd, SW_SHOW);
            UpdateWindow(hwnd);
            splash.pump();
            Some(splash)
        }
    }

    /// 更新解压进度并处理窗口消息，保持画面流畅
    pub fn set_progress(&mut self, progress: f32) {
        let p = progress.clamp(0.0, 1.0);
        let now = Instant::now();
        let due = now.duration_since(self.last_redraw) >= Duration::from_millis(40);
        if p >= 1.0 || (p > self.progress && due) {
            self.progress = p;
            self.last_redraw = now;
            self.redraw();
        }
        self.pump();
    }

    /// 更新底部阶段说明文字
    pub fn set_stage(&mut self, stage: &str) {
        self.stage = wide(stage);
        self.last_redraw = Instant::now();
        self.redraw();
        self.pump();
    }

    /// 标记为解压完成，进入启动阶段
    pub fn set_complete(&mut self) {
        self.progress = 1.0;
        self.set_stage("正在启动程序…");
    }

    /// 处理当前线程所有挂起消息
    pub fn pump(&mut self) {
        unsafe {
            let mut msg: Msg = std::mem::zeroed();
            while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    fn redraw(&self) {
        unsafe {
            if !self.hwnd.is_null() && IsWindow(self.hwnd) != 0 {
                InvalidateRect(self.hwnd, ptr::null(), 0);
                UpdateWindow(self.hwnd);
            }
        }
    }

    fn paint(&self, hdc: HDC) {
        unsafe {
            let mut rc: Rect = std::mem::zeroed();
            GetClientRect(self.hwnd, &mut rc);
            let w = rc.right.max(1);
            let h = rc.bottom.max(1);

            // 双缓冲，避免进度刷新时闪烁
            let mem = CreateCompatibleDC(hdc);
            let bmp = CreateCompatibleBitmap(hdc, w, h);
            let old_bmp = SelectObject(mem, bmp);

            let bg = CreateSolidBrush(COLOR_BG);
            FillRect(mem, &rc, bg);
            DeleteObject(bg);

            if !self.icon.is_null() {
                DrawIconEx(mem, 28, 38, self.icon, ICON_SIZE, ICON_SIZE, 0, ptr::null_mut(), DI_NORMAL);
            }

            SetBkMode(mem, TRANSPARENT);

            // 主标题
            SetTextColor(mem, COLOR_TITLE);
            let old_font = SelectObject(mem, self.font_title);
            let mut r = Rect {
                left: 92,
                top: 34,
                right: w - 24,
                bottom: 64,
            };
            DrawTextW(
                mem,
                self.title.as_ptr(),
                -1,
                &mut r,
                DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS | DT_NOPREFIX,
            );

            // 程序名
            SetTextColor(mem, COLOR_SUB);
            SelectObject(mem, self.font_program);
            let mut r = Rect {
                left: 92,
                top: 62,
                right: w - 24,
                bottom: 86,
            };
            DrawTextW(
                mem,
                self.program.as_ptr(),
                -1,
                &mut r,
                DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS | DT_NOPREFIX,
            );

            // 进度条（圆角裁剪）
            let bar = Rect {
                left: 28,
                top: 116,
                right: w - 28,
                bottom: 124,
            };
            let rgn = CreateRoundRectRgn(bar.left, bar.top, bar.right + 1, bar.bottom + 1, 8, 8);
            let saved = SaveDC(mem);
            SelectClipRgn(mem, rgn);
            let track = CreateSolidBrush(COLOR_TRACK);
            FillRect(mem, &bar, track);
            DeleteObject(track);
            let fill_w = ((bar.right - bar.left) as f32 * self.progress.clamp(0.0, 1.0)).round() as i32;
            if fill_w > 0 {
                let fill = Rect {
                    left: bar.left,
                    top: bar.top,
                    right: bar.left + fill_w,
                    bottom: bar.bottom,
                };
                let brush = CreateSolidBrush(COLOR_FILL);
                FillRect(mem, &fill, brush);
                DeleteObject(brush);
            }
            RestoreDC(mem, saved);
            DeleteObject(rgn);

            // 底部阶段文字与百分比
            SelectObject(mem, self.font_small);
            SetTextColor(mem, COLOR_SUB);
            let mut r = Rect {
                left: 28,
                top: 132,
                right: w - 84,
                bottom: 154,
            };
            DrawTextW(
                mem,
                self.stage.as_ptr(),
                -1,
                &mut r,
                DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS | DT_NOPREFIX,
            );

            let percent = format!(
                "{}%",
                (self.progress.clamp(0.0, 1.0) * 100.0).round() as i32
            );
            let pct = wide(&percent);
            let mut r = Rect {
                left: w - 96,
                top: 132,
                right: w - 28,
                bottom: 154,
            };
            SetTextColor(mem, COLOR_PERCENT);
            DrawTextW(
                mem,
                pct.as_ptr(),
                -1,
                &mut r,
                DT_RIGHT | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX,
            );

            SelectObject(mem, old_font);

            BitBlt(hdc, 0, 0, w, h, mem, 0, 0, SRCCOPY);
            SelectObject(mem, old_bmp);
            DeleteObject(bmp);
            DeleteDC(mem);
        }
    }
}

impl Drop for Splash {
    fn drop(&mut self) {
        unsafe {
            STATE = ptr::null_mut();
            if !self.hwnd.is_null() && IsWindow(self.hwnd) != 0 {
                DestroyWindow(self.hwnd);
            }
            if self.icon_owned && !self.icon.is_null() {
                DestroyIcon(self.icon);
            }
            if !self.font_title.is_null() {
                DeleteObject(self.font_title);
            }
            if !self.font_program.is_null() {
                DeleteObject(self.font_program);
            }
            if !self.font_small.is_null() {
                DeleteObject(self.font_small);
            }
        }
    }
}

/// 判断指定进程是否已经创建了可见的顶层窗口（用于衔接启动画面与主窗口）
pub fn has_visible_window(pid: u32) -> bool {
    struct Ctx {
        pid: u32,
        found: bool,
    }

    unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> i32 {
        unsafe {
            let ctx = &mut *(lparam as *mut Ctx);
            let mut owner = 0u32;
            GetWindowThreadProcessId(hwnd, &mut owner);
            if owner == ctx.pid && IsWindowVisible(hwnd) != 0 {
                let mut rect: Rect = std::mem::zeroed();
                if GetWindowRect(hwnd, &mut rect) != 0
                    && rect.right - rect.left > 60
                    && rect.bottom - rect.top > 30
                {
                    ctx.found = true;
                    return 0;
                }
            }
        }
        1
    }

    let mut ctx = Ctx {
        pid,
        found: false,
    };
    unsafe {
        let _ = EnumWindows(Some(callback), &mut ctx as *mut Ctx as LPARAM);
    }
    ctx.found
}
