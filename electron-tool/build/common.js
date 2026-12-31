'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

function run(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      windowsHide: true,
      cwd: options.cwd,
      stdio: options.quiet ? 'ignore' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    if (child.stdout) child.stdout.on('data', (c) => { stdout += c.toString(); });
    if (child.stderr) child.stderr.on('data', (c) => { stderr += c.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${path.basename(exe)} 失败 (${code}): ${(stderr || stdout).slice(-400)}`));
    });
  });
}

const KEEP_LOCALES = new Set(['en-US.pak', 'zh-CN.pak']);

async function extractRuntime(zip, dest, sevenZip) {
  await fs.promises.mkdir(dest, { recursive: true });
  await run(sevenZip, ['x', zip, `-o${dest}`, '-y']);
}

/** 只保留必要语言包，减小打包体积与缓存占用。 */
async function pruneLocales(runtime) {
  const localesDir = path.join(runtime, 'locales');
  if (!fs.existsSync(localesDir)) return;
  for (const name of await fs.promises.readdir(localesDir)) {
    if (!KEEP_LOCALES.has(name)) {
      await fs.promises.rm(path.join(localesDir, name), { force: true });
    }
  }
}

function patch(exe, rcedit, options) {
  const args = [exe];
  if (options.icon) args.push('--set-icon', options.icon);
  if (options.manifest) args.push('--application-manifest', options.manifest);
  for (const [k, v] of Object.entries(options.strings || {})) {
    args.push('--set-version-string', k, String(v));
  }
  if (options.fileVersion) args.push('--set-file-version', options.fileVersion);
  if (options.productVersion) args.push('--set-product-version', options.productVersion);
  return run(rcedit, args);
}

module.exports = { ROOT, run, extractRuntime, pruneLocales, patch };
