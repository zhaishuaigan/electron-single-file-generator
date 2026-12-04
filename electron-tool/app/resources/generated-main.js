'use strict';

// 生成程序的主进程入口：
// - 若前端目录自带 main.js，则交给用户的 main.js 接管（主进程加载它）
// - 否则按工具配置加载 index.html

const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = __dirname;
const FRONTEND = path.join(ROOT, 'frontend');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const USER_MAIN = path.join(FRONTEND, 'main.js');
const RESIZE_MODES = new Set(['allow', 'lock_width', 'lock_height', 'lock_both']);

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (error) {
    return {};
  }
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

// 有 main.js：在主进程加载用户的入口，工作目录切到前端目录，保证相对路径资源可用
if (fs.existsSync(USER_MAIN)) {
  try {
    process.chdir(FRONTEND);
  } catch (error) {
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
