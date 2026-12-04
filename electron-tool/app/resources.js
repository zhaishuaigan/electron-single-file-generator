'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app } = require('electron');

/**
 * 资源解析：
 * - 开发时 app 在 electron-tool/app，资源来自项目根 templates/assets
 * - 打包后 app 在 <runtime>/resources/app，资源来自同目录 resources/
 * 不依赖 app.isPackaged，直接按目录结构判断。
 */
function getResource(name) {
  const bundled = path.join(__dirname, 'resources', name);
  if (fs.existsSync(bundled)) return bundled;

  const root = path.resolve(__dirname, '..');
  const candidates = [
    path.join(root, 'templates', name),
    path.join(root, 'assets', name),
    path.join(root, 'templates', 'tools', name),
    path.join(root, 'node_modules', 'rcedit', 'bin', name),
  ];
  const found = candidates.find((item) => fs.existsSync(item));
  if (found) return found;

  // 打包环境兜底：process.resourcesPath/resources/app/resources
  const packaged = path.join(process.resourcesPath || root, 'resources', 'app', 'resources', name);
  return fs.existsSync(packaged) ? packaged : bundled;
}

function getResources() {
  return {
    electronZip: getResource('electron_app.zip'),
    sfx: getResource('7zSD.sfx'),
    sevenZip: getResource('7z.exe'),
    rcedit: getResource('rcedit-x64.exe'),
    manifest: getResource('manifest.bin'),
    defaultIcon: getResource('default_icon.ico'),
    generatedMain: getResource('generated-main.js'),
    launcher: path.join(__dirname, 'resources', 'launcher.exe'),
  };
}

module.exports = { getResource, getResources };
