'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ROOT, run, extractRuntime, pruneLocales, patch } = require('./common');

const PROJECT = path.join(ROOT, '..');
const TEMPLATES = path.join(PROJECT, 'templates');
const ASSETS = path.join(PROJECT, 'assets');
const OUTPUT_DIR = path.join(ROOT, '..', 'output');
const COUNT_FILE = path.join(ROOT, '..', '.build-count');

function peekBuildCount() {
  let count = 0;
  try {
    count = parseInt(fs.readFileSync(COUNT_FILE, 'utf8').trim(), 10) || 0;
  } catch {}
  return count + 1;
}

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${p(date.getMonth() + 1)}.${p(date.getDate())}`;
}

function makeOutputName() {
  return `Electron打包工具-${stamp()}.${peekBuildCount()}.exe`;
}

const STRINGS = {
  CompanyName: 'Electron单文件生成器',
  FileDescription: 'Electron单文件生成器',
  FileVersion: '1.0.0.0',
  InternalName: 'Electron单文件生成器',
  LegalCopyright: 'Copyright © 2026',
  OriginalFilename: 'Electron打包工具.exe',
  ProductName: 'Electron单文件生成器',
  ProductVersion: '1.0.0.0',
};

async function main() {
  const sevenZip = path.join(TEMPLATES, 'tools', '7z.exe');
  const rcedit = path.join(ROOT, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  const icon = path.join(ASSETS, 'tool_icon.ico');
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'builder-tool-'));
  try {
    console.log('== 构建 Electron 版单文件工具 ==');
    const outputName = makeOutputName();
    const outputPath = path.join(OUTPUT_DIR, outputName);
    STRINGS.OriginalFilename = outputName;
    const runtime = path.join(work, 'runtime');
    console.log('1/6 展开 Electron 运行环境');
    await extractRuntime(path.join(TEMPLATES, 'electron_app.zip'), runtime, sevenZip);
    await pruneLocales(runtime);

    console.log('2/6 写入工具应用');
    const appDir = path.join(runtime, 'resources', 'app');
    await fsp.rm(appDir, { recursive: true, force: true });
    await fsp.cp(path.join(ROOT, 'app'), appDir, { recursive: true });
    await fsp.cp(path.join(ROOT, 'node_modules'), path.join(appDir, 'node_modules'), { recursive: true });

    console.log('3/6 复制内置资源');
    const resDir = path.join(appDir, 'resources');
    await fsp.mkdir(resDir, { recursive: true });
    const files = [
      [path.join(TEMPLATES, 'electron_app.zip'), 'electron_app.zip'],
      [path.join(TEMPLATES, '7zSD.sfx'), '7zSD.sfx'],
      [path.join(TEMPLATES, 'manifest.bin'), 'manifest.bin'],
      [path.join(TEMPLATES, 'tools', '7z.exe'), '7z.exe'],
      [path.join(ASSETS, 'default_icon.ico'), 'default_icon.ico'],
      [icon, 'tool_icon.ico'],
      [rcedit, 'rcedit-x64.exe'],
    ];
    for (const [src, name] of files) await fsp.copyFile(src, path.join(resDir, name));
    await fsp.copyFile(path.join(TEMPLATES, 'tools', '7z.dll'), path.join(resDir, '7z.dll'));

    console.log('4/6 写入图标与版本信息');
    await patch(path.join(runtime, 'electron.exe'), rcedit, { icon, strings: STRINGS, fileVersion: '1.0.0.0', productVersion: '1.0.0.0' });
    const launcher = path.join(work, 'launcher.exe');
    await fsp.copyFile(path.join(resDir, 'launcher.exe'), launcher);
    await patch(launcher, rcedit, {
      icon,
      manifest: path.join(TEMPLATES, 'manifest.bin'),
      strings: STRINGS,
      fileVersion: '1.0.0.0',
      productVersion: '1.0.0.0',
    });

    console.log('5/6 压缩程序（首次运行解压到缓存，之后秒开）');
    const archive = path.join(work, 'payload.zip');
    await run(sevenZip, ['a', '-tzip', '-mm=Deflate', '-mx=9', '-y', archive, '.'], { cwd: runtime });

    console.log('6/6 生成单文件 EXE');
    await fsp.mkdir(OUTPUT_DIR, { recursive: true });
    const launcherBuffer = await fsp.readFile(launcher);
    const archiveBuffer = await fsp.readFile(archive);
    await fsp.writeFile(outputPath, Buffer.concat([launcherBuffer, archiveBuffer]));
    fs.writeFileSync(COUNT_FILE, String(peekBuildCount()), 'utf8');
    console.log(`完成：${outputPath}`);
    console.log(`大小：${(fs.statSync(outputPath).size / 1024 / 1024).toFixed(1)} MB`);
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
