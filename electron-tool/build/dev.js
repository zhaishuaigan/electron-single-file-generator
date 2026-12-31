'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ROOT, extractRuntime, pruneLocales } = require('./common');

const PROJECT = path.join(ROOT, '..');
const RUNTIME = path.join(ROOT, 'runtime');
const ZIP = path.join(PROJECT, 'templates', 'electron_app.zip');
const SEVENZIP = path.join(PROJECT, 'templates', 'tools', '7z.exe');

async function main() {
  if (!fs.existsSync(path.join(RUNTIME, 'electron.exe'))) {
    console.log('正在解压开发运行环境...');
    await extractRuntime(ZIP, RUNTIME, SEVENZIP);
  }
  await pruneLocales(RUNTIME);

  // 与最终打包一致：把工具应用放到 resources/app
  const appDir = path.join(RUNTIME, 'resources', 'app');
  await fsp.rm(appDir, { recursive: true, force: true });
  await fsp.cp(path.join(ROOT, 'app'), appDir, { recursive: true });
  await fsp.cp(path.join(ROOT, 'node_modules'), path.join(appDir, 'node_modules'), { recursive: true });
  // 资源在开发时直接从项目根读取（resources.js 的 app.isPackaged 分支在解包 EXE 中才生效）
  // 这里保持默认，resources.js 会用项目根路径。

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(path.join(RUNTIME, 'electron.exe'), [], {
    cwd: RUNTIME,
    env,
    windowsHide: true,
    stdio: 'inherit',
  });
  child.on('close', (code) => process.exit(code || 0));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
