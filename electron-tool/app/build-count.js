'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 开发时与仓库根目录的 .build-count 共用；打包成单文件工具后
// 无法定位源码仓库，因此同时在用户目录保存一份累计计数，保证跨运行递增。
const REPO_COUNT_FILE = path.resolve(__dirname, '..', '..', '.build-count');
const LOCAL_COUNT_FILE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'ElectronSingleFileBuilder',
  'build-count'
);

function readCount(file) {
  try {
    const value = parseInt(fs.readFileSync(file, 'utf8').trim(), 10);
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

function currentBuildCount() {
  return Math.max(readCount(REPO_COUNT_FILE), readCount(LOCAL_COUNT_FILE));
}

function nextBuildCount() {
  const next = currentBuildCount() + 1;
  writeCount(REPO_COUNT_FILE, next);
  writeCount(LOCAL_COUNT_FILE, next);
  return next;
}

/** 生成 PE 文件版本：年.月.日.总编译次数（如 2026.12.31.6） */
function formatVersion(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}.${nextBuildCount()}`;
}

module.exports = { currentBuildCount, nextBuildCount, formatVersion };
