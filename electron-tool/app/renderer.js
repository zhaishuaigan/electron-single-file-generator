'use strict';

const $ = (id) => document.getElementById(id);
const api = window.builderApi;

const state = {
  dark: true,
  iconAuto: false,
  iconManual: false,
  settingIcon: false,
  building: false,
  lastResult: '',
};

const RESIZE_MODES = {
  normal: 'normal', maximized: 'maximized', fullscreen: 'fullscreen', frameless: 'frameless',
};
const WINDOW_MODES = ['normal', 'maximized', 'fullscreen', 'frameless'];
const RESIZE_VALUES = ['allow', 'lock_width', 'lock_height', 'lock_both'];

function setTheme(dark) {
  state.dark = dark;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  $('themeBtn').textContent = dark ? '☀ 浅色主题' : '☾ 深色主题';
}

async function init() {
  const iconData = await api.toolIconData();
  if (iconData) $('toolIcon').src = iconData;
  setTheme(true);
  bindEvents();
  await refreshMaxState();
  await refreshPinState();
}

function appendLog(message) {
  const log = $('log');
  log.textContent += (log.textContent ? '\n' : '') + message;
  log.scrollTop = log.scrollHeight;
}

function setStatus(el, text, kind) {
  el.textContent = text;
  el.className = 'status-line' + (kind ? ' ' + kind : '');
}

async function setIconValue(iconPath, auto) {
  state.settingIcon = true;
  $('iconInput').value = iconPath || '';
  state.settingIcon = false;
  state.iconAuto = !!auto && !!iconPath;
  state.iconManual = !auto && !!iconPath;
  const preview = $('iconPreview');
  if (!iconPath) {
    preview.textContent = '默认';
    setStatus($('iconHint'), '选择前端目录时自动识别图标，留空使用默认图标');
  } else {
    const data = await api.readImage(iconPath);
    preview.innerHTML = data ? `<img src="${data}" alt="">` : '预览失败';
    setStatus($('iconHint'),
      auto ? `✓ 已自动识别图标：${iconPath.split(/[\\/]/).pop()}` : '已选择图标',
      auto ? 'ok' : '');
  }
}

function selectSegment(groupId, selector) {
  document.querySelectorAll(`#${groupId} .seg`).forEach((button) => {
    button.classList.toggle('active', button.dataset.value === selector);
  });
}

function applyBuildConfig(config) {
  if (typeof config.appName === 'string') $('nameInput').value = config.appName;
  if (typeof config.company === 'string') $('companyInput').value = config.company;
  selectSegment('modeGroup', WINDOW_MODES.includes(config.windowMode) ? config.windowMode : 'normal');
  selectSegment('resizeGroup', RESIZE_VALUES.includes(config.resizeMode) ? config.resizeMode : 'allow');
  const width = parseInt(config.width, 10);
  const height = parseInt(config.height, 10);
  if (!Number.isNaN(width)) $('widthInput').value = Math.max(320, Math.min(3840, width));
  if (!Number.isNaN(height)) $('heightInput').value = Math.max(240, Math.min(2160, height));
  if (typeof config.outputPath === 'string') $('outputInput').value = config.outputPath;
}

async function chooseDirectory() {
  const dir = await api.pickDirectory();
  if (!dir) return;
  await applyDirectory(dir);
}

async function applyDirectory(dir) {
  $('dirInput').value = dir;
  const name = dir.split(/[\\/]/).filter(Boolean).pop() || '我的桌面程序';
  const config = await api.loadConfig(dir);
  if (config) {
    applyBuildConfig(config);
    if (!config.outputPath) {
      const parent = dir.replace(/[\\/][^\\/]*$/, '');
      $('outputInput').value = `${parent}\\${config.appName || name}.exe`;
    }
    const count = parseInt(config.buildCount, 10);
    appendLog('✓ 已读取源码目录中的 build.conf，恢复上次配置' +
      (Number.isFinite(count) && count > 0 ? `（累计编译 ${count} 次）` : ''));
  } else {
    if (!$('nameInput').value.trim()) $('nameInput').value = name;
    if (!$('outputInput').value.trim()) {
      const parent = dir.replace(/[\\/][^\\/]*$/, '');
      $('outputInput').value = `${parent}\\${name}.exe`;
    }
  }
  const configuredIcon = config && typeof config.iconPath === 'string' ? config.iconPath.trim() : '';
  if (configuredIcon && await api.fileSize(configuredIcon) > 0) {
    await setIconValue(configuredIcon, false);
  } else if (config || !state.iconManual || state.iconAuto) {
    const icon = await api.detectIcon(dir);
    await setIconValue(icon, true);
  }
  await refreshDirStatus();
}

async function refreshDirStatus() {
  const dir = $('dirInput').value.trim();
  const ok = await api.checkIndex(dir);
  const hasMain = await api.checkMain(dir);
  let text;
  if (hasMain) {
    text = '✓ 检测到 main.js，将作为主进程入口' + (ok ? '（同时找到 index.html）' : '');
  } else if (ok) {
    text = '✓ 已找到 index.html（未检测到 main.js，将加载 index.html）';
  } else {
    text = '✗ 目录中既未找到 index.html，也未找到 main.js';
  }
  setStatus($('dirStatus'), text, (ok || hasMain) ? 'ok' : 'error');
}

async function chooseIcon() {
  const icon = await api.pickIcon();
  if (!icon) return;
  await setIconValue(icon, false);
}

async function chooseOutput() {
  const name = $('nameInput').value.trim() || '我的桌面程序';
  try {
    const path = await api.pickOutput(`${name}.exe`);
    if (path) $('outputInput').value = path;
  } catch (error) {
    appendLog(`✗ 选择输出路径失败：${error && error.message ? error.message : String(error)}`);
  }
}

async function validate(buildType = 'green') {
  const dir = $('dirInput').value.trim();
  const hasIndex = dir && await api.checkIndex(dir);
  const hasMain = dir && await api.checkMain(dir);
  if (!hasIndex && !hasMain) {
    showResult(false, '请选择包含 index.html 或 main.js 的目录。');
    return null;
  }
  let width = parseInt($('widthInput').value, 10);
  let height = parseInt($('heightInput').value, 10);
  if (Number.isNaN(width) || Number.isNaN(height)) {
    showResult(false, '窗口宽高必须是整数。');
    return null;
  }
  width = Math.max(320, Math.min(3840, width));
  height = Math.max(240, Math.min(2160, height));
  $('widthInput').value = width;
  $('heightInput').value = height;

  let output = $('outputInput').value.trim();
  if (!output) {
    const name = $('nameInput').value.trim() || '我的桌面程序';
    const parent = dir.replace(/[\\/][^\\/]*$/, '');
    const suffix = buildType === 'install' ? '_安装包' : '';
    output = `${parent}\\${name}${suffix}.exe`;
  }
  if (!/\.exe$/i.test(output)) output += '.exe';
  $('outputInput').value = output;

  return {
    sourceDir: dir,
    outputPath: output,
    appName: $('nameInput').value.trim() || '我的桌面程序',
    company: $('companyInput').value.trim(),
    windowMode: document.querySelector('#modeGroup .seg.active').dataset.value,
    width, height,
    resizeMode: document.querySelector('#resizeGroup .seg.active').dataset.value,
    iconPath: $('iconInput').value.trim() || null,
  };
}

async function generate(buildType = 'green') {
  if (state.building) return;
  const data = await validate(buildType);
  if (!data) return;
  data.buildType = buildType;
  state.building = true;
  const greenBtn = $('greenBtn');
  const installBtn = $('installBtn');
  const targetBtn = buildType === 'install' ? installBtn : greenBtn;
  greenBtn.disabled = true;
  installBtn.disabled = true;
  greenBtn.textContent = '生成绿色版';
  installBtn.textContent = '生成安装包版';
  targetBtn.textContent = '正在生成，请稍候...';
  $('progress').classList.add('show');
  $('log').textContent = '';

  try {
    const result = await api.build(data);
    if (result.ok) {
      appendLog(`✓ 生成完成：${result.path}`);
      appendLog(`✓ 文件大小：${(result.size / 1024 / 1024).toFixed(1)} MB`);
      const message = buildType === 'install'
        ? '安装包版已生成，运行后可选择安装目录并自动创建快捷方式。'
        : '绿色版已生成，双击即可运行，无需安装任何依赖。';
      showResult(true, message, result.path, result.size);
    } else {
      appendLog(`✗ 生成失败：${result.error}`);
      showResult(false, result.error);
    }
  } finally {
    state.building = false;
    greenBtn.disabled = false;
    installBtn.disabled = false;
    greenBtn.textContent = '生成绿色版';
    installBtn.textContent = '生成安装包版';
    $('progress').classList.remove('show');
  }
}

async function testRun() {
  const dir = $('dirInput').value.trim();
  const hasIndex = dir && await api.checkIndex(dir);
  const hasMain = dir && await api.checkMain(dir);
  if (!hasIndex && !hasMain) {
    showResult(false, '请先选择包含 index.html 或 main.js 的目录。');
    return;
  }
  let width = parseInt($('widthInput').value, 10);
  let height = parseInt($('heightInput').value, 10);
  if (Number.isNaN(width) || Number.isNaN(height)) {
    showResult(false, '窗口宽高必须是整数。');
    return;
  }
  width = Math.max(320, Math.min(3840, width));
  height = Math.max(240, Math.min(2160, height));

  const result = await api.testRun({
    sourceDir: dir,
    appName: $('nameInput').value.trim() || '测试运行',
    windowMode: document.querySelector('#modeGroup .seg.active').dataset.value,
    width, height,
    resizeMode: document.querySelector('#resizeGroup .seg.active').dataset.value,
    iconPath: $('iconInput').value.trim() || null,
  });
  if (result.ok) {
    const entry = result.mode === 'main' ? 'main.js 入口' : 'index.html 入口';
    appendLog(`✓ 测试运行已启动（${entry}，PID ${result.pid}），关闭测试窗口即可结束`);
  } else {
    appendLog(`✗ 测试运行启动失败：${result.error}`);
    showResult(false, result.error);
  }
}

api.onBuildLog((message) => appendLog(message));

function showResult(success, message, path, size) {
  state.lastResult = path || '';
  $('resultHeading').textContent = success ? '生成完成' : '生成失败';
  $('modalTitle').textContent = success ? '生成完成' : '生成失败';
  $('resultMessage').textContent = message;
  $('resultBadge').textContent = success ? '✓' : '✕';
  $('resultBadge').classList.toggle('error', !success);
  $('resultDetail').classList.toggle('hidden', !success || !path);
  $('copyPathBtn').classList.toggle('hidden', !success || !path);
  if (path) {
    $('resultPath').textContent = path;
    $('resultSize').textContent = size ? `文件大小：${(size / 1024 / 1024).toFixed(1)} MB` : '';
  }
  $('resultMask').classList.remove('hidden');
}

function hideResult() { $('resultMask').classList.add('hidden'); }

async function refreshMaxState() {
  const max = await api.isMaximized();
  $('maxBtn').innerHTML = max ? '&#10067;' : '&#9633;';
}

async function refreshPinState() {
  const pinned = await api.isAlwaysOnTop();
  const button = $('pinBtn');
  button.classList.toggle('active', pinned);
  button.textContent = pinned ? '📌 已置顶' : '📌 置顶';
  button.title = pinned ? '取消窗口置顶' : '窗口置顶';
}

// 结果弹窗拖动
let modalDrag = null;
$('modalBar').addEventListener('mousedown', (e) => {
  if (e.target.id === 'modalClose') return;
  const modal = $('resultModal');
  const rect = modal.getBoundingClientRect();
  modalDrag = { x: e.clientX - rect.left, y: e.clientY - rect.top };
});
document.addEventListener('mousemove', (e) => {
  if (!modalDrag) return;
  const modal = $('resultModal');
  const x = Math.max(0, Math.min(window.innerWidth - modal.offsetWidth, e.clientX - modalDrag.x));
  const y = Math.max(0, Math.min(window.innerHeight - modal.offsetHeight, e.clientY - modalDrag.y));
  modal.style.position = 'fixed';
  modal.style.left = x + 'px';
  modal.style.top = y + 'px';
  modal.style.transform = 'none';
});
document.addEventListener('mouseup', () => { modalDrag = null; });

function bindEvents() {
  $('themeBtn').addEventListener('click', () => setTheme(!state.dark));
  $('pinBtn').addEventListener('click', async () => {
    await api.toggleAlwaysOnTop();
    await refreshPinState();
  });
  $('minBtn').addEventListener('click', () => api.minimize());
  $('maxBtn').addEventListener('click', async () => { await api.maximize(); await refreshMaxState(); });
  $('closeBtn').addEventListener('click', () => api.close());
  $('dirBtn').addEventListener('click', chooseDirectory);
  $('iconBtn').addEventListener('click', chooseIcon);
  $('outputBtn').addEventListener('click', chooseOutput);
  $('greenBtn').addEventListener('click', () => generate('green'));
  $('installBtn').addEventListener('click', () => generate('install'));
  $('testRunBtn').addEventListener('click', testRun);
  $('nameInput').addEventListener('input', refreshDirStatus);

  // 标题栏拖动（主进程按位移移动窗口）
  const titlebar = $('titlebar');
  let dragging = false;
  titlebar.addEventListener('mousedown', (e) => {
    if (e.target.closest('.titlebar-controls')) return;
    dragging = true;
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    api.drag({ x: e.movementX, y: e.movementY });
  });
  document.addEventListener('mouseup', () => { dragging = false; });
  titlebar.addEventListener('dblclick', async (e) => {
    if (e.target.closest('.titlebar-controls')) return;
    await api.maximize();
    await refreshMaxState();
  });

  document.querySelectorAll('#modeGroup .seg').forEach((button) => {
    button.addEventListener('click', () => selectSegment('modeGroup', button.dataset.value));
  });
  document.querySelectorAll('#resizeGroup .seg').forEach((button) => {
    button.addEventListener('click', () => selectSegment('resizeGroup', button.dataset.value));
  });
  selectSegment('modeGroup', 'normal');
  selectSegment('resizeGroup', 'allow');

  $('modalClose').addEventListener('click', hideResult);
  $('okBtn').addEventListener('click', hideResult);
  $('copyPathBtn').addEventListener('click', () => {
    if (state.lastResult) api.writeClipboard(state.lastResult);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideResult(); });
}

init();
