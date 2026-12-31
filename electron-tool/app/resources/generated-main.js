'use strict';

// 生成程序的主进程入口：
// - 安装包版：首次运行选择安装目录，复制运行时并创建快捷方式，然后启动已安装的程序
// - 绿色版有 main.js：交给用户的 main.js 接管（主进程加载它）
// - 绿色版没有 main.js：按工具配置加载 index.html

const { app, BrowserWindow, Menu, dialog } = require('electron');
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

function debug(message) {
  if (!process.env.SINGLEFILE_LAUNCHER_DEBUG) return;
  try {
    const log = path.join(os.tmpdir(), 'singlefile-launcher.log');
    fs.appendFileSync(log, `${Date.now()} [installer] ${message}\n`, 'utf8');
  } catch (_error) {
    // 忽略日志失败
  }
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

function copyRuntime(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.launcher-ready' || entry.name === 'launcher-config.json' || entry.name === 'default_app.asar') continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRuntime(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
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

async function runInstaller() {
  const launcherConfig = loadJson(LAUNCHER_CONFIG_PATH);
  const appConfig = loadConfig();
  const appName = launcherConfig.appName || appConfig.name || '我的桌面程序';
  const company = launcherConfig.company || appConfig.company || '';
  const defaultDir = path.join(
    process.env.LOCALAPPDATA || os.tmpdir(),
    'Programs',
    sanitizeName(appName)
  );

  debug(`installer start appName=${appName} default=${defaultDir}`);
  let installDir;
  if (process.env.SINGLEFILE_INSTALL_DIR) {
    installDir = path.resolve(process.env.SINGLEFILE_INSTALL_DIR);
  } else {
    const picked = await dialog.showOpenDialog({
      title: `选择 ${appName} 的安装目录`,
      defaultPath: defaultDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths.length) {
      debug('installer cancelled');
      dialog.showMessageBoxSync({ type: 'info', title: '安装', message: '已取消安装。' });
      return;
    }
    installDir = path.resolve(picked.filePaths[0]);
  }
  const resolvedRuntime = path.resolve(RUNTIME_ROOT);
  if (installDir === resolvedRuntime || installDir.startsWith(resolvedRuntime + path.sep)) {
    throw new Error('不能安装到临时缓存目录，请选择其他位置。');
  }
  debug(`install dir=${installDir}`);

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
  copyRuntime(resolvedRuntime, installDir);
  debug('runtime copied');

  if (!fs.existsSync(targetExe) || fs.statSync(targetExe).size < 180 * 1024 * 1024) {
    throw new Error('安装文件不完整，请检查磁盘空间后重试。');
  }

  try {
    createShortcuts(installDir, targetExe, appName, company);
  } catch (error) {
    debug(`shortcut warning: ${error && error.message}`);
    dialog.showMessageBoxSync({
      type: 'warning',
      title: '安装',
      message: '程序已安装，但创建快捷方式失败，可手动到安装目录运行 electron.exe。',
    });
  }

  launchInstalled(targetExe, installDir);
}

const installMode = String(loadJson(LAUNCHER_CONFIG_PATH).mode || '').toLowerCase() === 'install';

if (installMode) {
  app.whenReady().then(async () => {
    try {
      await runInstaller();
    } catch (error) {
      debug(`installer error: ${error && error.message}`);
      dialog.showErrorBox('安装失败', String((error && error.message) || error));
    }
    app.quit();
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
