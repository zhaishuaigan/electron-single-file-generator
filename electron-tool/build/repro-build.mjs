import path from 'node:path';
import fs from 'node:fs';
import { buildExe } from '../app/builder.mjs';

const root = 'C:\\Users\\zhais\\WorkBuddy\\2026-12-03-20-50-50';
const resources = {
  electronZip: path.join(root, 'templates', 'electron_app.zip'),
  sevenZip: path.join(root, 'templates', 'tools', '7z.exe'),
  sfx: path.join(root, 'templates', '7zSD.sfx'),
  launcher: path.join(root, 'electron-tool', 'app', 'resources', 'launcher.exe'),
  rcedit: path.join(root, 'electron-tool', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
  manifest: path.join(root, 'templates', 'manifest.bin'),
  defaultIcon: path.join(root, 'assets', 'default_icon.ico'),
  generatedMain: path.join(root, 'electron-tool', 'app', 'resources', 'generated-main.js'),
};

// 用真实 PNG 图标模拟用户选图标的场景
const iconPng = fs.readFileSync(path.join(root, 'assets', 'tool_icon.png'));

const result = await buildExe({
  sourceDir: path.join(root, 'output', 'demo'),
  outputPath: path.join(root, 'build', 'repro_generated.exe'),
  appName: '复现测试程序',
  company: '测试公司',
  windowMode: 'normal',
  width: 1024,
  height: 700,
  resizeMode: 'allow',
  iconPng,
  resources,
}, (message) => console.log('[LOG]', message));

console.log('RESULT', result, fs.statSync(result).size);
