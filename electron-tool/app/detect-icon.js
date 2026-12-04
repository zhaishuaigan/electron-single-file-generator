'use strict';

const path = require('node:path');
const fs = require('node:fs');

const ICON_EXTS = new Set(['.ico', '.png', '.jpg', '.jpeg', '.bmp', '.webp']);
const ICON_NAMES = [
  'favicon.ico', 'icon.ico', 'app.ico', 'logo.ico',
  'favicon.png', 'icon.png', 'logo.png', 'app.png',
  'apple-touch-icon.png', 'android-chrome-192x192.png',
];
const ICON_FOLDERS = ['', 'public', 'assets', 'static', 'images', 'img', 'resources', 'src'];

function decodeUrl(value) {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

function localIcon(source, raw) {
  let value = decodeUrl(String(raw || '').trim());
  if (!value || /^(https?:)?\/\//i.test(value) || value.startsWith('data:')) return null;
  value = value.split(/[?#]/, 1)[0];
  const candidate = path.resolve(source, value.replace(/^[/\\]+/, ''));
  const relative = path.relative(path.resolve(source), candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  try {
    if (fs.statSync(candidate).isFile() && ICON_EXTS.has(path.extname(candidate).toLowerCase())) {
      return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

function detectIcon(sourceDir) {
  const source = path.resolve(sourceDir);
  const index = path.join(source, 'index.html');
  if (fs.existsSync(index)) {
    let page = '';
    try {
      page = fs.readFileSync(index, 'utf8').slice(0, 500000);
    } catch {
      page = '';
    }
    const tags = page.match(/<link\b[^>]*>/gi) || [];
    for (const tag of tags) {
      if (!/\brel\s*=\s*['"]?[^'" >]*\bicon\b/i.test(tag)) continue;
      let match = tag.match(/href\s*=\s*(['"])(.*?)\1/i);
      const value = match ? match[2] : (tag.match(/href\s*=\s*([^\s>]+)/i) || [])[1];
      const found = localIcon(source, value);
      if (found) return found;
    }
  }

  for (const manifestPath of [path.join(source, 'manifest.json'), path.join(source, 'public', 'manifest.json')]) {
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const item of Array.isArray(data.icons) ? data.icons : []) {
        const found = localIcon(source, item && item.src);
        if (found) return found;
      }
    } catch {
      // 忽略无效 manifest
    }
  }

  for (const folder of ICON_FOLDERS) {
    const base = folder ? path.join(source, folder) : source;
    for (const name of ICON_NAMES) {
      const candidate = path.join(base, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
  }

  for (const folder of ['', 'public', 'assets', 'static', 'images', 'img'].map((item) => item ? path.join(source, item) : source)) {
    if (!fs.existsSync(folder)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(folder).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    } catch {
      continue;
    }
    for (const name of entries) {
      const candidate = path.join(folder, name);
      const stem = path.parse(name).name.toLowerCase();
      if (fs.statSync(candidate).isFile() && ICON_EXTS.has(path.extname(candidate).toLowerCase())
        && ['favicon', 'icon', 'logo', 'app'].some((key) => stem.includes(key))) {
        return candidate;
      }
    }
  }
  return null;
}

module.exports = { detectIcon };
