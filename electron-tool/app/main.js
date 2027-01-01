'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, dialog, nativeImage, clipboard, Menu } = require('electron');
const { getResources, getResource } = require('./resources');
const { detectIcon } = require('./detect-icon');
const buildCount = require('./build-count');

const APP_TITLE = 'Electron单文件生成器';

// 测试运行模式：由工具拉起的独立 Electron 进程直接加载用户项目，不经过打包
function readTestRunConfig() {
  const raw = process.env.BUILDER_TEST_RUN;
  if (!raw) return null;
  try {
    const config = JSON.parse(decodeURIComponent(raw));
    return config && config.sourceDir ? config : null;
  } catch {
    return null;
  }
}
const testRunConfig = readTestRunConfig();

let mainWindow = null;

app.setAppUserModelId(testRunConfig
  ? 'Electron.SingleFileBuilder.TestRun'
  : 'Electron.SingleFileBuilder.Tool.20261204');

function iconToPng(iconPath) {
  if (!iconPath || !fs.existsSync(iconPath)) return null;
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) return null;
  const size = image.getSize();
  const side = Math.min(size.width, size.height);
  if (side < 1) return null;
  if (size.width !== size.height) {
    image = image.crop({
      x: Math.floor((size.width - side) / 2),
      y: Math.floor((size.height - side) / 2),
      width: side,
      height: side,
    });
  }
  return image.resize({ width: 256, height: 256 }).toPNG();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: Math.min(940, Math.max(700, screenWorkHeight() - 80)),
    minWidth: 820,
    minHeight: 700,
    center: true,
    frame: false,
    transparent: true,
    alwaysOnTop: false,
    resizable: true,
    backgroundColor: '#00000000',
    icon: getResource('tool_icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

function screenWorkHeight() {
  const { screen } = require('electron');
  return screen.getPrimaryDisplay().workAreaSize.height;
}

// ---------- 测试运行 ----------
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
    if (resizeMode === 'lock_width' && touchesWidth) event.preventDefault();
    if (resizeMode === 'lock_height' && touchesHeight) event.preventDefault();
  });
}

function createTestWindow(config) {
  const mode = config.windowMode || 'normal';
  const resizeMode = config.resizeMode || 'allow';
  const iconPath = config.iconPath && fs.existsSync(config.iconPath)
    ? config.iconPath : getResource('default_icon.ico');
  const options = {
    width: Number(config.width) || 1200,
    height: Number(config.height) || 800,
    minWidth: 320,
    minHeight: 240,
    resizable: resizeMode !== 'lock_both',
    backgroundColor: '#ffffff',
    title: config.appName || '测试运行',
    icon: iconPath,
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
  win.loadFile(path.join(config.sourceDir, 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
}

function startTestRun(config) {
  const userMain = path.join(config.sourceDir, 'main.js');
  if (fs.existsSync(userMain)) {
    try { process.chdir(config.sourceDir); } catch { /* 切换失败时仍使用绝对路径加载 */ }
    require(userMain);
  } else {
    app.whenReady().then(() => createTestWindow(config));
  }
}

if (testRunConfig) {
  startTestRun(testRunConfig);
  app.on('window-all-closed', () => app.quit());
} else {
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

// ---------- 窗口控制 ----------
ipcMain.handle('window:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle('window:close', () => mainWindow && mainWindow.close());
ipcMain.handle('window:is-maximized', () => !!(mainWindow && mainWindow.isMaximized()));
ipcMain.handle('window:toggle-always-on-top', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(next);
  return next;
});
ipcMain.handle('window:is-always-on-top', () => !!(mainWindow && mainWindow.isAlwaysOnTop()));
ipcMain.on('window:drag', (_event, delta) => {
  if (!mainWindow || mainWindow.isMaximized()) return;
  const [x, y] = mainWindow.getPosition();
  mainWindow.setPosition(x + delta.x, y + delta.y, false);
});

// ---------- 文件选择 ----------
ipcMain.handle('dialog:directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '请选择前端目录（index.html 或 main.js）',
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('dialog:icon', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择程序图标',
    properties: ['openFile'],
    filters: [
      { name: '图标或图片', extensions: ['ico', 'png', 'jpg', 'jpeg', 'bmp', 'webp'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('dialog:output', async (_event, defaultPath) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '保存可执行程序到',
    defaultPath: typeof defaultPath === 'string' && defaultPath.trim() ? defaultPath : undefined,
    filters: [{ name: '可执行程序', extensions: ['exe'] }],
  });
  return result.canceled ? null : result.filePath;
});

// ---------- 目录检查与图标识别 ----------
ipcMain.handle('fs:check-index', (_event, dir) => {
  return !!dir && fs.existsSync(path.join(dir, 'index.html'));
});
ipcMain.handle('fs:check-main', (_event, dir) => {
  return !!dir && fs.existsSync(path.join(dir, 'main.js'));
});
ipcMain.handle('app:tool-icon', () => {
  const image = nativeImage.createFromPath(getResource('tool_icon.ico'));
  return image.isEmpty() ? '' : image.toDataURL();
});
ipcMain.handle('clipboard:write', (_event, text) => clipboard.writeText(String(text || '')));
ipcMain.handle('icon:detect', (_event, dir) => detectIcon(dir));
ipcMain.handle('fs:size', (_event, file) => {
  try { return fs.statSync(file).size; } catch { return 0; }
});
ipcMain.handle('fs:read-image', (_event, file) => {
  try {
    const image = nativeImage.createFromPath(file);
    return image.isEmpty() ? '' : image.toDataURL();
  } catch {
    return '';
  }
});

// ---------- 生成配置 build.conf ----------
const BUILD_CONF_NAME = 'build.conf';

function saveBuildConfig(dir, data, count) {
  const config = {
    appName: data.appName || '',
    company: data.company || '',
    iconPath: data.iconPath || '',
    windowMode: data.windowMode || 'normal',
    width: data.width,
    height: data.height,
    resizeMode: data.resizeMode || 'allow',
    outputPath: data.outputPath || '',
    buildCount: count,
  };
  try {
    fs.writeFileSync(
      path.join(dir, BUILD_CONF_NAME),
      JSON.stringify(config, null, 2) + '\n',
      'utf8'
    );
    return null;
  } catch (error) {
    return String((error && error.message) || error);
  }
}

ipcMain.handle('config:load', (_event, dir) => {
  try {
    if (!dir) return null;
    const file = path.join(dir, BUILD_CONF_NAME);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.buildCount) {
      buildCount.syncFromCount(parsed.buildCount);
    }
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
});

// ---------- 打包 ----------
ipcMain.handle('build', async (event, data) => {
  try {
    const count = buildCount.nextBuildCount(data.sourceDir);
    const saveError = saveBuildConfig(data.sourceDir, data, count);
    if (saveError) {
      event.sender.send('build:log', `提示：写入 build.conf 失败（${saveError}）`);
    }
    const { buildExe } = await import(pathToFileURL(path.join(__dirname, 'builder.mjs')).href);
    const result = await buildExe({
      sourceDir: data.sourceDir,
      outputPath: data.outputPath,
      appName: data.appName,
      company: data.company,
      windowMode: data.windowMode,
      width: data.width,
      height: data.height,
      resizeMode: data.resizeMode,
      iconPng: iconToPng(data.iconPath),
      resources: getResources(),
      buildType: data.buildType || 'green',
      buildCount: count,
    }, (message) => event.sender.send('build:log', message));
    return { ok: true, path: result, size: fs.statSync(result).size };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
});

// 测试运行：拉起独立 Electron 进程直接运行用户项目（不打包、不生成 EXE）
ipcMain.handle('test:run', (_event, data) => {
  try {
    const sourceDir = String((data && data.sourceDir) || '');
    if (!sourceDir || !fs.existsSync(sourceDir)) {
      return { ok: false, error: '前端目录不存在' };
    }
    const hasMain = fs.existsSync(path.join(sourceDir, 'main.js'));
    const hasIndex = fs.existsSync(path.join(sourceDir, 'index.html'));
    if (!hasMain && !hasIndex) {
      return { ok: false, error: '目录中既未找到 main.js，也未找到 index.html' };
    }
    const config = {
      sourceDir,
      appName: (data && data.appName) || '测试运行',
      windowMode: (data && data.windowMode) || 'normal',
      width: (data && data.width) || 1200,
      height: (data && data.height) || 800,
      resizeMode: (data && data.resizeMode) || 'allow',
      iconPath: (data && data.iconPath) || '',
    };
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    env.BUILDER_TEST_RUN = encodeURIComponent(JSON.stringify(config));
    // 注意：测试运行必须保持 GUI 窗口可见，不能用 windowsHide（会隐藏 Electron 窗口）
    const child = spawn(process.execPath, [__dirname], {
      env,
      cwd: __dirname,
      windowsHide: false,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, pid: child.pid, mode: hasMain ? 'main' : 'index' };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
});
