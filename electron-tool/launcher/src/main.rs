#![windows_subsystem = "windows"]

mod splash;

use std::env;
use std::ffi::{c_void, OsStr};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use zip::ZipArchive;

use splash::Splash;

const DETACHED_PROCESS: u32 = 0x0000_0008;
const FILE_ATTRIBUTE_HIDDEN: u32 = 0x0000_0002;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x0000_0010;
const MB_ICONERROR: u32 = 0x0000_0010;
const MIN_ELECTRON_SIZE: u64 = 180 * 1024 * 1024;
const SAMPLE_SIZE: usize = 128 * 1024;
const CACHE_FORMAT: &str = "singlefile-launcher-v1";

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(
        h_wnd: *mut c_void,
        lp_text: *const u16,
        lp_caption: *const u16,
        u_type: u32,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn SetFileAttributesW(lp_file_name: *const u16, dw_file_attributes: u32) -> i32;
}

struct Fnv(u64);

impl Fnv {
    fn new() -> Self {
        Fnv(0xcbf2_9ce4_8422_2325)
    }

    fn write(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.0 ^= byte as u64;
            self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }

    fn finish(self) -> u64 {
        self.0
    }
}

fn wide(text: &str) -> Vec<u16> {
    OsStr::new(text)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn wide_path(path: &Path) -> Vec<u16> {
    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn show_error(message: &str) {
    let text = wide(&format!("启动失败：{}\n\n请检查磁盘空间后重试。", message));
    let caption = wide("单文件程序");
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_ICONERROR,
        );
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn debug(message: &str) {
    if env::var_os("SINGLEFILE_LAUNCHER_DEBUG").is_none() {
        return;
    }
    let log_path = env::temp_dir().join("singlefile-launcher.log");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(file, "{} {}", now_ms(), message);
    }
}

fn fingerprint(exe: &Path) -> Result<String, String> {
    let metadata = fs::metadata(exe).map_err(|e| format!("无法读取自身文件：{}", e))?;
    let size = metadata.len();
    let mut file = File::open(exe).map_err(|e| format!("无法打开自身文件：{}", e))?;
    let mut buffer = vec![0u8; SAMPLE_SIZE];
    let mut hash = Fnv::new();

    hash.write(&size.to_le_bytes());
    hash.write(CACHE_FORMAT.as_bytes());

    let head = file
        .read(&mut buffer)
        .map_err(|e| format!("读取文件头失败：{}", e))?;
    hash.write(&buffer[..head]);

    if size > SAMPLE_SIZE as u64 {
        file.seek(SeekFrom::End(-(SAMPLE_SIZE as i64)))
            .map_err(|e| format!("定位文件尾失败：{}", e))?;
        let tail = file
            .read(&mut buffer)
            .map_err(|e| format!("读取文件尾失败：{}", e))?;
        hash.write(&buffer[..tail]);
    }

    Ok(format!("{:016x}", hash.finish()))
}

fn cache_root() -> PathBuf {
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(env::temp_dir)
        .join("SingleFileLauncher")
}

fn valid_cache(cache: &Path, fingerprint: &str) -> bool {
    let marker = cache.join(".launcher-ready");
    let electron = cache.join("electron.exe");
    match (fs::read_to_string(&marker), fs::metadata(&electron)) {
        (Ok(value), Ok(metadata)) => {
            value.trim() == fingerprint && metadata.len() > MIN_ELECTRON_SIZE
        }
        _ => false,
    }
}

fn set_hidden(path: &Path) {
    let wide_path = wide_path(path);
    unsafe {
        SetFileAttributesW(
            wide_path.as_ptr(),
            FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_DIRECTORY,
        );
    }
}

fn extract(
    exe: &Path,
    temp: &Path,
    fingerprint: &str,
    mut splash: Option<&mut Splash>,
) -> Result<(), String> {
    let _ = fs::remove_dir_all(temp);
    fs::create_dir_all(temp).map_err(|e| format!("无法创建临时目录：{}", e))?;

    let file = File::open(exe).map_err(|e| format!("无法打开程序包：{}", e))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("内置资源包损坏：{}", e))?;

    let total: u64 = {
        let mut sum = 0u64;
        for index in 0..archive.len() {
            if let Ok(item) = archive.by_index_raw(index) {
                if !item.is_dir() {
                    sum += item.size();
                }
            }
        }
        sum.max(1)
    };
    let mut done: u64 = 0;
    let mut buffer = vec![0u8; 64 * 1024];

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("读取资源失败：{}", e))?;
        let raw_name = entry.name().replace('\\', "/");
        let parts: Vec<&str> = raw_name
            .split('/')
            .filter(|part| !part.is_empty() && *part != "." && *part != "..")
            .collect();
        if parts.is_empty() {
            continue;
        }

        let mut target = temp.to_path_buf();
        for part in parts {
            target.push(part);
        }

        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| format!("无法创建目录 {:?}：{}", target, e))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("无法创建目录 {:?}：{}", parent, e))?;
            }
            let mut output = File::create(&target)
                .map_err(|e| format!("无法写入文件 {:?}：{}", target, e))?;
            loop {
                let read = entry
                    .read(&mut buffer)
                    .map_err(|e| format!("解压文件 {:?} 失败：{}", target, e))?;
                if read == 0 {
                    break;
                }
                output
                    .write_all(&buffer[..read])
                    .map_err(|e| format!("写入文件 {:?} 失败：{}", target, e))?;
                done += read as u64;
                if let Some(splash) = splash.as_deref_mut() {
                    splash.set_progress(done as f32 / total as f32);
                }
            }
        }
    }

    if let Some(splash) = splash.as_deref_mut() {
        splash.set_progress(1.0);
    }

    fs::write(temp.join(".launcher-ready"), fingerprint)
        .map_err(|e| format!("无法写入缓存标记：{}", e))?;
    set_hidden(temp);
    Ok(())
}

fn cleanup_stale(root: &Path, current: &str) {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if path.file_name() == Some(OsStr::new(current)) {
            continue;
        }
        let stale = fs::metadata(path.join(".launcher-ready"))
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|time| SystemTime::now().duration_since(time).ok())
            .map(|age| age.as_secs() > 30 * 24 * 60 * 60)
            .unwrap_or(false);
        if stale {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

fn run() -> Result<(), String> {
    let exe = env::current_exe().map_err(|e| format!("无法定位程序路径：{}", e))?;
    let fingerprint = fingerprint(&exe)?;
    let root = cache_root();
    fs::create_dir_all(&root).map_err(|e| format!("无法创建缓存目录：{}", e))?;
    set_hidden(&root);

    let cache = root.join(&fingerprint);
    debug(&format!(
        "start exe={} fingerprint={} cache={}",
        exe.display(),
        fingerprint,
        cache.display()
    ));

    // 仅首次启动需要解压，此时显示启动画面，避免用户以为程序没有响应
    let mut splash: Option<Box<Splash>> = None;

    if !valid_cache(&cache, &fingerprint) {
        debug("cache miss, extracting payload");
        let program = exe
            .file_stem()
            .map(|stem| stem.to_string_lossy().trim().to_string())
            .unwrap_or_default();
        splash = Splash::show(&exe, &program);

        let temp = root.join(format!("{}.tmp-{}", fingerprint, std::process::id()));
        if let Err(error) = extract(&exe, &temp, &fingerprint, splash.as_deref_mut()) {
            let _ = fs::remove_dir_all(&temp);
            return Err(error);
        }

        if cache.exists() {
            debug("another instance prepared cache, discarding temp");
            let _ = fs::remove_dir_all(&temp);
        } else if let Err(error) = fs::rename(&temp, &cache) {
            if valid_cache(&cache, &fingerprint) {
                let _ = fs::remove_dir_all(&temp);
            } else {
                return Err(format!("无法写入运行缓存：{}", error));
            }
        }
        set_hidden(&cache);
        debug("cache ready");
    } else {
        debug("cache hit");
    }

    cleanup_stale(&root, &fingerprint);

    let electron = cache.join("electron.exe");
    if !electron.exists() {
        return Err("缓存中缺少 electron.exe".to_string());
    }

    let mut command = Command::new(&electron);
    command.current_dir(&cache);
    command.args(env::args_os().skip(1));
    command.env_remove("ELECTRON_RUN_AS_NODE");
    command.creation_flags(DETACHED_PROCESS);
    command.stdin(Stdio::null());
    command.stdout(Stdio::null());
    command.stderr(Stdio::null());

    let child = command
        .spawn()
        .map_err(|e| format!("无法启动 Electron 运行时：{}", e))?;
    debug("electron spawned");

    // 保持启动画面，直到主窗口出现后再关闭，衔接更自然
    if let Some(splash) = splash.as_mut() {
        splash.set_complete();
        wait_for_window(splash, child.id());
    }
    Ok(())
}

fn wait_for_window(splash: &mut Splash, pid: u32) {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(8) {
        splash.pump();
        if splash::has_visible_window(pid) {
            std::thread::sleep(Duration::from_millis(120));
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    splash.pump();
}

fn main() {
    if let Err(error) = run() {
        debug(&format!("error: {}", error));
        show_error(&error);
    }
}
