'use strict';

// 生成程序的主进程入口：
// - 安装包版：显示安装向导（选择安装目录 → 复制文件并展示进度 → 创建快捷方式 → 完成），
//   设置 SINGLEFILE_INSTALL_DIR 时跳过界面直接静默安装
// - 绿色版有 main.js：交给用户的 main.js 接管（主进程加载它）
// - 绿色版没有 main.js：按工具配置加载 index.html

const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const ROOT = __dirname;
const RUNTIME_ROOT = path.resolve(ROOT, '..', '..');
const FRONTEND = path.join(ROOT, 'frontend');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const LAUNCHER_CONFIG_PATH = path.join(RUNTIME_ROOT, 'launcher-config.json');
const USER_MAIN = path.join(FRONTEND, 'main.js');
const RESIZE_MODES = new Set(['allow', 'lock_width', 'lock_height', 'lock_both']);
const SKIP_COPY_NAMES = new Set(['.launcher-ready', 'launcher-config.json', 'default_app.asar']);

let installerWin = null;
let installerBusy = false;
let installerResult = null;

function debug(message) {
  if (!process.env.SINGLEFILE_LAUNCHER_DEBUG) return;
  try {
    const log = path.join(os.tmpdir(), 'singlefile-launcher.log');
    fs.appendFileSync(log, `${Date.now()} [installer] ${message}\n`, 'utf8');
  } catch (_error) {
    // 忽略日志失败
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_error) {
    return {};
  }
}

function loadConfig() {
  return loadJson(CONFIG_PATH);
}

function sanitizeName(name) {
  const cleaned = String(name || '我的桌面程序')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  return cleaned || '我的桌面程序';
}

function getAppInfo() {
  const launcherConfig = loadJson(LAUNCHER_CONFIG_PATH);
  const appConfig = loadConfig();
  const appName = launcherConfig.appName || appConfig.name || '我的桌面程序';
  const company = launcherConfig.company || appConfig.company || '';
  const defaultDir = path.join(
    process.env.LOCALAPPDATA || os.tmpdir(),
    'Programs',
    sanitizeName(appName)
  );
  return { appName, company, defaultDir };
}

function normalizeResizeMode(config) {
  const raw = String(config.resize_mode || '').trim().toLowerCase();
  if (RESIZE_MODES.has(raw)) return raw;
  return config.resizable === false ? 'lock_both' : 'allow';
}

function applyResizeLimit(win, resizeMode) {
  if (resizeMode === 'lock_both') {
    win.setResizable(false);
    return;
  }
  if (resizeMode === 'allow') return;

  win.setResizable(true);
  win.on('will-resize', (event, newBounds, details) => {
    const current = win.getBounds();
    const edges = details && Array.isArray(details.edges)
      ? details.edges.map((edge) => String(edge).toLowerCase())
      : [];
    const widthChanged = newBounds.width !== current.width;
    const heightChanged = newBounds.height !== current.height;
    const touchesWidth = edges.includes('left') || edges.includes('right') || widthChanged;
    const touchesHeight = edges.includes('top') || edges.includes('bottom') || heightChanged;

    if (resizeMode === 'lock_width' && touchesWidth) {
      event.preventDefault();
    } else if (resizeMode === 'lock_height' && touchesHeight) {
      event.preventDefault();
    }
  });
}

function createWindow() {
  const config = loadConfig();
  const mode = config.window_mode || 'normal';
  const resizeMode = normalizeResizeMode(config);
  const options = {
    width: Number(config.width) || 1200,
    height: Number(config.height) || 800,
    minWidth: 320,
    minHeight: 240,
    resizable: resizeMode !== 'lock_both',
    backgroundColor: '#ffffff',
    icon: path.join(ROOT, 'icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  };

  if (mode === 'fullscreen') options.fullscreen = true;
  if (mode === 'frameless') options.frame = false;

  const win = new BrowserWindow(options);
  applyResizeLimit(win, resizeMode);
  if (mode === 'maximized') win.maximize();

  Menu.setApplicationMenu(null);

  const entry = path.join(FRONTEND, config.entry || 'index.html');
  win.loadFile(entry);
}

function psLiteral(value) {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

function createShortcut(lnkPath, target, workdir, icon, description) {
  const script = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$lnk = $ws.CreateShortcut(${psLiteral(lnkPath)})`,
    `$lnk.TargetPath = ${psLiteral(target)}`,
    `$lnk.WorkingDirectory = ${psLiteral(workdir)}`,
    `$lnk.IconLocation = ${psLiteral(icon)}`,
    `$lnk.Description = ${psLiteral(description)}`,
    '$lnk.Save()',
  ].join('; ');
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, stdio: 'ignore', timeout: 30000 }
  );
}

function createShortcuts(installDir, targetExe, appName, company) {
  const safeName = sanitizeName(appName);
  const desktop = path.join(os.homedir(), 'Desktop');
  const programs = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs'
  );
  const startMenu = company
    ? path.join(programs, sanitizeName(company))
    : programs;
  fs.mkdirSync(desktop, { recursive: true });
  fs.mkdirSync(startMenu, { recursive: true });

  const installedIcon = path.join(installDir, 'resources', 'app', 'icon.ico');
  const icon = fs.existsSync(installedIcon) ? installedIcon : targetExe;
  const description = `${appName} - 桌面程序`;
  const lnkName = `${safeName}.lnk`;

  createShortcut(path.join(desktop, lnkName), targetExe, installDir, icon, description);
  createShortcut(path.join(startMenu, lnkName), targetExe, installDir, icon, description);
  debug('shortcuts created');
}

function launchInstalled(targetExe, installDir) {
  const child = spawn(targetExe, [], {
    cwd: installDir,
    detached: true,
    windowsHide: false,
    stdio: 'ignore',
  });
  child.unref();
  debug(`installed app spawned pid=${child.pid}`);
}

/** 列出待复制的运行时文件及总大小，供进度计算使用。 */
function collectRuntimeFiles(src) {
  const files = [];
  let total = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_COPY_NAMES.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const size = fs.statSync(full).size;
        files.push({ from: full, rel: path.relative(src, full), size });
        total += size;
      }
    }
  };
  walk(src);
  return { files, total };
}

function copyFileTracked(from, to, onDelta) {
  return new Promise((resolve, reject) => {
    const rs = fs.createReadStream(from, { highWaterMark: 1024 * 1024 });
    const ws = fs.createWriteStream(to);
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      rs.destroy();
      ws.destroy();
      reject(error);
    };
    rs.on('data', (chunk) => onDelta(chunk.length));
    rs.on('error', fail);
    ws.on('error', fail);
    ws.on('finish', () => { if (!failed) resolve(); });
    rs.pipe(ws);
  });
}

/**
 * 执行安装：复制运行时、校验、创建快捷方式。
 * @param {string} installDir 安装目录（绝对路径）
 * @param {function} onProgress 进度回调 ({ step, percent, detail })
 */
async function performInstall(installDir, onProgress = () => {}) {
  const appInfo = getAppInfo();
  const { appName, company } = appInfo;
  const resolvedRuntime = path.resolve(RUNTIME_ROOT);

  onProgress({ step: 'prepare', percent: 2, detail: '正在准备安装环境...' });
  await delay(150);

  if (installDir === resolvedRuntime || installDir.startsWith(resolvedRuntime + path.sep)) {
    throw new Error('不能安装到临时缓存目录，请选择其他位置。');
  }

  const targetExe = path.join(installDir, 'electron.exe');
  if (fs.existsSync(targetExe)) {
    let handle;
    try {
      handle = fs.openSync(targetExe, 'r+');
    } catch (_error) {
      throw new Error('程序正在运行，请先关闭后再安装。');
    } finally {
      if (handle !== undefined) fs.closeSync(handle);
    }
  }

  fs.mkdirSync(installDir, { recursive: true });

  onProgress({ step: 'copy', percent: 4, detail: '正在扫描程序文件...' });
  const { files, total } = collectRuntimeFiles(resolvedRuntime);
  if (!files.length || total <= 0) throw new Error('安装源文件缺失，请重新运行安装程序。');

  let copied = 0;
  let lastReport = 0;
  const reportCopy = (file) => {
    const now = Date.now();
    const percent = 4 + Math.min(1, copied / total) * 84;
    if (now - lastReport >= 70 || copied >= total) {
      lastReport = now;
      onProgress({
        step: 'copy',
        percent: Math.round(percent),
        detail: `正在复制 ${file}（${(copied / 1024 / 1024).toFixed(1)} / ${(total / 1024 / 1024).toFixed(1)} MB）`,
      });
    }
  };

  for (const file of files) {
    const dest = path.join(installDir, file.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (file.size >= 4 * 1024 * 1024) {
      await copyFileTracked(file.from, dest, (delta) => {
        copied += delta;
        reportCopy(file.rel);
      });
    } else {
      fs.copyFileSync(file.from, dest);
      copied += file.size;
      reportCopy(file.rel);
    }
  }
  onProgress({ step: 'copy', percent: 90, detail: '程序文件复制完成' });
  debug('runtime copied');
  await delay(250);

  if (!fs.existsSync(targetExe) || fs.statSync(targetExe).size < 180 * 1024 * 1024) {
    throw new Error('安装文件不完整，请检查磁盘空间后重试。');
  }

  onProgress({ step: 'shortcuts', percent: 93, detail: '正在创建桌面快捷方式...' });
  await delay(180);
  try {
    createShortcuts(installDir, targetExe, appName, company);
  } catch (error) {
    debug(`shortcut warning: ${error && error.message}`);
    throw new Error('程序文件已复制，但创建快捷方式失败，可手动到安装目录运行 electron.exe。');
  }
  onProgress({ step: 'shortcuts', percent: 98, detail: '正在完成安装...' });
  await delay(250);
  onProgress({ step: 'done', percent: 100, detail: '安装完成' });

  return { appName, company, installDir, targetExe };
}

// ---------- 安装包版：静默安装（自动化测试 / 高级用法） ----------

async function runSilentInstaller() {
  const installDir = path.resolve(process.env.SINGLEFILE_INSTALL_DIR);
  debug(`silent install dir=${installDir}`);
  const result = await performInstall(installDir);
  launchInstalled(result.targetExe, result.installDir);
}

// ---------- 安装包版：安装向导界面 ----------

const INSTALLER_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>安装向导</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; height: 100%; background: transparent; overflow: hidden;
    font-family: "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif; color: #1a1a1a;
    user-select: none; }
  .window { position: relative; height: 100%; background: #f7f7f7; border: 1px solid #d8d8d8; border-radius: 14px;
    overflow: hidden; display: flex; flex-direction: column; }
  .titlebar { height: 38px; flex: 0 0 38px; display: flex; align-items: center; justify-content: flex-end;
    padding: 0 8px; -webkit-app-region: drag; }
  .close-btn { -webkit-app-region: no-drag; width: 32px; height: 26px; border: none; border-radius: 6px;
    background: transparent; color: #666; font-size: 16px; line-height: 1; cursor: pointer; font-family: inherit; }
  .close-btn:hover { background: #e81123; color: #fff; }
  .body { flex: 1; padding: 0 32px 24px; display: flex; flex-direction: column; min-height: 0; }
  .page { display: none; flex: 1; flex-direction: column; min-height: 0; }
  .page.active { display: flex; }

  /* 欢迎页 */
  .welcome { align-items: center; text-align: center; padding-top: 6px; }
  .app-icon { width: 72px; height: 72px; border-radius: 16px; object-fit: contain; background: #fff;
    border: 1px solid #e2e2e2; padding: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.08); }
  .app-icon.hidden { visibility: hidden; }
  .app-name { margin: 16px 0 4px; font-size: 22px; font-weight: 700; letter-spacing: .5px; }
  .app-sub { font-size: 13px; color: #888; }
  .dir-card { margin-top: 22px; width: 100%; text-align: left; background: #fff; border: 1px solid #e2e2e2;
    border-radius: 10px; padding: 12px 14px; }
  .dir-label { font-size: 12px; color: #888; margin-bottom: 6px; }
  .dir-row { display: flex; align-items: center; gap: 10px; }
  .dir-path { flex: 1; font-size: 13px; color: #222; word-break: break-all; line-height: 1.45; }
  .link-btn { flex: 0 0 auto; border: 1px solid #d5d5d5; background: #fff; color: #222; border-radius: 8px;
    padding: 6px 12px; font-size: 12px; cursor: pointer; font-family: inherit; }
  .link-btn:hover { border-color: #111; }
  .welcome-foot { margin-top: auto; width: 100%; display: flex; gap: 12px; padding-top: 18px; }
  .btn { height: 42px; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer;
    font-family: inherit; border: 1px solid transparent; }
  .btn-ghost { flex: 0 0 110px; background: #fff; border-color: #d5d5d5; color: #333; }
  .btn-ghost:hover { border-color: #999; }
  .btn-primary { flex: 1; background: #161616; color: #fff; }
  .btn-primary:hover { background: #000; }
  .btn:disabled { opacity: .55; cursor: not-allowed; }
  .hint { font-size: 12px; color: #999; margin-top: 10px; }

  /* 进度页 */
  .progress-head { padding-top: 2px; }
  .progress-title { font-size: 20px; font-weight: 700; }
  .progress-sub { margin-top: 6px; font-size: 13px; color: #888; }
  .steps { margin-top: 20px; background: #fff; border: 1px solid #e2e2e2; border-radius: 10px; padding: 6px 16px; }
  .step { display: flex; align-items: center; gap: 12px; padding: 11px 0; border-bottom: 1px solid #f0f0f0; }
  .step:last-child { border-bottom: none; }
  .step-icon { width: 20px; height: 20px; border-radius: 50%; flex: 0 0 20px; display: flex; align-items: center;
    justify-content: center; font-size: 12px; border: 1.5px solid #cfcfcf; color: transparent; }
  .step.active .step-icon { border-color: #161616; border-top-color: transparent; animation: spin .8s linear infinite; }
  .step.done .step-icon { background: #161616; border-color: #161616; color: #fff; }
  .step-text { font-size: 14px; color: #999; }
  .step.active .step-text { color: #161616; font-weight: 700; }
  .step.done .step-text { color: #444; }
  .step-detail { margin-left: auto; font-size: 12px; color: #999; max-width: 220px; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .bar-wrap { margin-top: auto; padding-top: 18px; }
  .bar-top { display: flex; justify-content: space-between; font-size: 12px; color: #888; margin-bottom: 8px; }
  .bar { height: 8px; border-radius: 99px; background: #e6e6e6; overflow: hidden; }
  .bar-fill { height: 100%; width: 0%; border-radius: 99px; background: #161616; transition: width .18s ease; }
  .progress-note { margin-top: 12px; font-size: 12px; color: #999; text-align: center; }

  /* 完成页 / 错误页 */
  .center { align-items: center; text-align: center; padding-top: 24px; }
  .big-icon { width: 64px; height: 64px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-size: 30px; color: #fff; background: #161616; }
  .big-icon.error { background: #d83b3b; }
  .done-title { margin: 18px 0 6px; font-size: 22px; font-weight: 700; }
  .done-sub { font-size: 13px; color: #888; line-height: 1.6; word-break: break-all; }
  .check-row { margin-top: 20px; display: flex; align-items: center; gap: 8px; font-size: 13px; color: #333; cursor: pointer; }
  .check-row input { width: 16px; height: 16px; accent-color: #161616; cursor: pointer; }
  .center-foot { margin-top: auto; width: 100%; display: flex; gap: 12px; padding-top: 18px; }
  .err-msg { margin-top: 14px; font-size: 13px; color: #b02a2a; line-height: 1.6; word-break: break-all;
    background: #fff5f5; border: 1px solid #f3d1d1; border-radius: 8px; padding: 10px 14px; max-height: 96px; overflow: auto; }
  .sub-link { margin-top: 8px; font-size: 12px; color: #888; }
</style>
</head>
<body>
<div class="window">
  <div class="titlebar"><button class="close-btn" id="closeBtn" title="关闭">✕</button></div>
  <div class="body">
    <!-- 欢迎页 -->
    <div class="page active welcome" id="pageWelcome">
      <img class="app-icon hidden" id="appIcon" alt="">
      <div class="app-name" id="welcomeName">正在准备安装...</div>
      <div class="app-sub">桌面程序安装向导 · 版本 1.0.0</div>
      <div class="dir-card">
        <div class="dir-label">安装位置</div>
        <div class="dir-row">
          <div class="dir-path" id="dirPath">—</div>
          <button class="link-btn" id="chooseDirBtn">更改目录</button>
        </div>
      </div>
      <div class="welcome-foot">
        <button class="btn btn-ghost" id="cancelBtn">取消</button>
        <button class="btn btn-primary" id="startBtn">开始安装</button>
      </div>
      <div class="hint">安装过程将复制程序运行文件，并在桌面与开始菜单创建快捷方式</div>
    </div>

    <!-- 进度页 -->
    <div class="page" id="pageProgress">
      <div class="progress-head">
        <div class="progress-title" id="progressTitle">正在安装</div>
        <div class="progress-sub">请稍候，安装过程中请不要关闭窗口</div>
      </div>
      <div class="steps">
        <div class="step" data-step="prepare"><div class="step-icon">✓</div><div class="step-text">准备安装环境</div><div class="step-detail"></div></div>
        <div class="step" data-step="copy"><div class="step-icon">✓</div><div class="step-text">复制程序文件</div><div class="step-detail"></div></div>
        <div class="step" data-step="shortcuts"><div class="step-icon">✓</div><div class="step-text">创建桌面与开始菜单快捷方式</div><div class="step-detail"></div></div>
        <div class="step" data-step="done"><div class="step-icon">✓</div><div class="step-text">完成安装</div><div class="step-detail"></div></div>
      </div>
      <div class="bar-wrap">
        <div class="bar-top"><span id="barDetail">准备中...</span><span id="barPercent">0%</span></div>
        <div class="bar"><div class="bar-fill" id="barFill"></div></div>
        <div class="progress-note">安装完成后可在桌面或开始菜单启动程序</div>
      </div>
    </div>

    <!-- 完成页 -->
    <div class="page center" id="pageDone">
      <div class="big-icon">✓</div>
      <div class="done-title" id="doneTitle">安装完成</div>
      <div class="done-sub" id="doneSub"></div>
      <label class="check-row"><input type="checkbox" id="runCheck" checked><span id="runLabel">立即运行程序</span></label>
      <div class="sub-link">已在桌面和开始菜单创建快捷方式</div>
      <div class="center-foot">
        <button class="btn btn-primary" id="finishBtn">完成</button>
      </div>
    </div>

    <!-- 错误页 -->
    <div class="page center" id="pageError">
      <div class="big-icon error">!</div>
      <div class="done-title">安装失败</div>
      <div class="err-msg" id="errMsg"></div>
      <div class="center-foot">
        <button class="btn btn-ghost" id="errCloseBtn">关闭</button>
        <button class="btn btn-primary" id="retryBtn">重试</button>
      </div>
    </div>
  </div>
</div>
<script>
const { ipcRenderer } = require('electron');
const $ = (id) => document.getElementById(id);
const STEP_ORDER = ['prepare', 'copy', 'shortcuts', 'done'];
let info = null;
let installDir = '';
let busy = false;
let completed = false;

function showPage(name) {
  for (const page of document.querySelectorAll('.page')) page.classList.remove('active');
  $('page' + name).classList.add('active');
}

function resetSteps() {
  for (const step of document.querySelectorAll('.step')) {
    step.classList.remove('active', 'done');
    step.querySelector('.step-detail').textContent = '';
  }
}

function updateProgress(p) {
  if (!p) return;
  const idx = STEP_ORDER.indexOf(p.step);
  if (idx >= 0) {
    document.querySelectorAll('.step').forEach((el) => {
      const i = STEP_ORDER.indexOf(el.dataset.step);
      el.classList.toggle('done', i < idx || (p.step === 'done' && i === idx));
      el.classList.toggle('active', i === idx && p.step !== 'done');
      if (i === idx && p.detail) el.querySelector('.step-detail').textContent = '';
    });
  }
  const percent = Math.max(0, Math.min(100, Number(p.percent) || 0));
  $('barFill').style.width = percent + '%';
  $('barPercent').textContent = Math.round(percent) + '%';
  if (p.detail) $('barDetail').textContent = p.detail;
}

async function startInstall() {
  if (busy) return;
  if (!installDir) return;
  busy = true;
  resetSteps();
  updateProgress({ step: 'prepare', percent: 0, detail: '正在准备安装环境...' });
  showPage('Progress');
  const res = await ipcRenderer.invoke('installer:start', installDir);
  busy = false;
  if (res && res.ok) {
    completed = true;
    updateProgress({ step: 'done', percent: 100, detail: '安装完成' });
    await new Promise((r) => setTimeout(r, 380));
    $('doneTitle').textContent = info.appName + ' 安装完成';
    $('doneSub').textContent = '已安装到：' + res.installDir;
    $('runLabel').textContent = '立即运行 ' + info.appName;
    showPage('Done');
  } else {
    $('errMsg').textContent = (res && res.error) || '未知错误';
    showPage('Error');
  }
}

ipcRenderer.on('installer:progress', (_event, p) => updateProgress(p));

ipcRenderer.invoke('installer:info').then((data) => {
  info = data;
  installDir = data.defaultDir;
  $('welcomeName').textContent = data.appName;
  $('dirPath').textContent = installDir;
  $('progressTitle').textContent = '正在安装 ' + data.appName;
  if (data.icon) {
    $('appIcon').src = data.icon;
    $('appIcon').classList.remove('hidden');
  }
});

$('chooseDirBtn').addEventListener('click', async () => {
  if (busy || completed) return;
  const dir = await ipcRenderer.invoke('installer:choose-dir', installDir);
  if (dir) {
    installDir = dir;
    $('dirPath').textContent = dir;
  }
});

$('startBtn').addEventListener('click', startInstall);
$('retryBtn').addEventListener('click', startInstall);
$('cancelBtn').addEventListener('click', () => ipcRenderer.send('installer:cancel'));
$('closeBtn').addEventListener('click', () => {
  if (completed) ipcRenderer.invoke('installer:finish', { launch: false });
  else ipcRenderer.send('installer:cancel');
});
$('errCloseBtn').addEventListener('click', () => ipcRenderer.send('installer:cancel'));
$('finishBtn').addEventListener('click', () => {
  ipcRenderer.invoke('installer:finish', { launch: $('runCheck').checked });
});
</script>
</body>
</html>`;

function getInstallerIcon() {
  try {
    const iconPath = path.join(ROOT, 'icon.ico');
    if (fs.existsSync(iconPath)) {
      const image = nativeImage.createFromPath(iconPath);
      if (!image.isEmpty()) return image.toDataURL();
    }
  } catch (_error) {
    // 忽略图标读取失败
  }
  return '';
}

function openInstallerWindow() {
  const info = getAppInfo();
  installerWin = new BrowserWindow({
    width: 600,
    height: 500,
    center: true,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    title: `安装 ${info.appName}`,
    icon: path.join(ROOT, 'icon.ico'),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
    },
  });
  Menu.setApplicationMenu(null);
  installerWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(INSTALLER_HTML)}`);
  installerWin.on('close', (event) => {
    if (installerBusy) event.preventDefault();
  });
  installerWin.on('closed', () => {
    installerWin = null;
    app.quit();
  });
}

function registerInstallerIpc() {
  ipcMain.handle('installer:info', () => {
    const info = getAppInfo();
    return { ...info, icon: getInstallerIcon() };
  });

  ipcMain.handle('installer:choose-dir', async (_event, current) => {
    const info = getAppInfo();
    const picked = await dialog.showOpenDialog(installerWin, {
      title: `选择 ${info.appName} 的安装目录`,
      defaultPath: current || info.defaultDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    return path.resolve(picked.filePaths[0]);
  });

  ipcMain.handle('installer:start', async (_event, dir) => {
    if (installerBusy) return { ok: false, error: '正在安装中，请稍候。' };
    installerBusy = true;
    try {
      const installDir = path.resolve(String(dir || ''));
      debug(`installer start appName=${getAppInfo().appName} dir=${installDir}`);
      const result = await performInstall(installDir, (progress) => {
        if (installerWin && !installerWin.isDestroyed()) {
          installerWin.webContents.send('installer:progress', progress);
        }
      });
      installerResult = result;
      debug('installer finished');
      return { ok: true, installDir: result.installDir };
    } catch (error) {
      debug(`installer error: ${error && error.message}`);
      return { ok: false, error: String((error && error.message) || error) };
    } finally {
      installerBusy = false;
    }
  });

  ipcMain.handle('installer:finish', (_event, payload) => {
    if (payload && payload.launch && installerResult) {
      try {
        launchInstalled(installerResult.targetExe, installerResult.installDir);
      } catch (error) {
        debug(`launch installed failed: ${error && error.message}`);
      }
    }
    app.quit();
  });

  ipcMain.on('installer:cancel', () => {
    if (installerBusy) return;
    app.quit();
  });
}

const installMode = String(loadJson(LAUNCHER_CONFIG_PATH).mode || '').toLowerCase() === 'install';

if (installMode) {
  app.whenReady().then(async () => {
    if (process.env.SINGLEFILE_INSTALL_DIR) {
      try {
        await runSilentInstaller();
      } catch (error) {
        debug(`installer error: ${error && error.message}`);
        dialog.showErrorBox('安装失败', String((error && error.message) || error));
      }
      app.quit();
      return;
    }
    registerInstallerIpc();
    openInstallerWindow();
  });
} else if (fs.existsSync(USER_MAIN)) {
  // 有 main.js：在主进程加载用户的入口，工作目录切到前端目录，保证相对路径资源可用
  try {
    process.chdir(FRONTEND);
  } catch (_error) {
    // 切换失败不影响 require(__dirname)
  }
  require(USER_MAIN);
} else {
  app.whenReady().then(createWindow);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

app.on('window-all-closed', () => {
  app.quit();
});
