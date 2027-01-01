'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 开发时与仓库根目录的 .build-count 共用；打包成单文件工具后
// 无法定位源码仓库，因此同时在用户目录保存一份累计计数，保证跨运行递增。
// 另外，源码目录的 build.conf 也保存一份 buildCount，换电脑或计数丢失时可恢复。
const REPO_COUNT_FILE = path.resolve(__dirname, '..', '..', '.build-count');
const LOCAL_COUNT_FILE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'ElectronSingleFileBuilder',
  'build-count'
);
const BUILD_CONF_NAME = 'build.conf';

function readCount(file) {
  try {
    const value = parseInt(fs.readFileSync(file, 'utf8').trim(), 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function readConfigCount(dir) {
  if (!dir) return 0;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, BUILD_CONF_NAME), 'utf8'));
    const value = parseInt(parsed && parsed.buildCount, 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeCount(file, count) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, String(count), 'utf8');
  } catch {}
}

function currentBuildCount(sourceDir) {
  return Math.max(
    readCount(REPO_COUNT_FILE),
    readCount(LOCAL_COUNT_FILE),
    readConfigCount(sourceDir)
  );
}

function nextBuildCount(sourceDir) {
  const next = currentBuildCount(sourceDir) + 1;
  writeCount(REPO_COUNT_FILE, next);
  writeCount(LOCAL_COUNT_FILE, next);
  return next;
}

/** 把外部读取到的累计次数（例如 build.conf 中）合并进本地计数，只增不减 */
function syncFromCount(count) {
  const value = parseInt(count, 10);
  if (!Number.isFinite(value) || value <= 0) return currentBuildCount();
  const merged = Math.max(currentBuildCount(), value);
  writeCount(REPO_COUNT_FILE, merged);
  writeCount(LOCAL_COUNT_FILE, merged);
  return merged;
}

/** 生成 PE 文件版本：年.月.日.总编译次数（如 2026.12.31.6） */
function formatVersion(date = new Date(), count) {
  const pad = (n) => String(n).padStart(2, '0');
  const n = Number.isInteger(count) && count > 0 ? count : nextBuildCount();
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}.${n}`;
}

module.exports = {
  currentBuildCount,
  nextBuildCount,
  syncFromCount,
  readConfigCount,
  formatVersion,
};
