import path from 'node:path';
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

for (const mode of ['with-main', 'no-main']) {
  const sourceDir = mode === 'with-main'
    ? path.join(root, 'build', 'mainjs_demo')
    : path.join(root, 'output', 'demo');
  const result = await buildExe({
    sourceDir,
    outputPath: path.join(root, 'build', `selftest_${mode}.exe`),
    appName: `自检-${mode}`,
    company: 'Electron工具',
    windowMode: 'normal',
    width: 1000,
    height: 700,
    resizeMode: 'allow',
    iconPng: null,
    resources,
  }, (message) => console.log(`[${mode}]`, message));
  console.log(`RESULT ${mode}:`, result);
}
