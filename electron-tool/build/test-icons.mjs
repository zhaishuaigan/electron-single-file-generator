import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pngToIco from 'png-to-ico';

const root = 'C://Users//zhais//WorkBuddy//2026-12-03-20-50-50';
const src = path.join(root, 'electron-tool', 'runtime', 'electron.exe');
const rcedit = path.join(root, 'electron-tool', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');

function runRcedit(exe, icon) {
  return new Promise((resolve, reject) => {
    const c = spawn(rcedit, [exe, '--set-icon', icon], { stdio: ['ignore','pipe','pipe'] });
    let err = '';
    c.stderr.on('data', d => err += d);
    c.on('close', code => code === 0 ? resolve() : reject(new Error(err.slice(-300))));
  });
}

const orig = fs.statSync(src).size;
console.log('original', orig);

// 1. 固定 ico
const a = path.join(root, 'build', 'icotest_fixed.exe');
await fsp.copyFile(src, a);
await runRcedit(a, path.join(root, 'assets', 'tool_icon.ico'));
console.log('fixed ico ->', fs.statSync(a).size);

// 2. png-to-ico 默认
const png = fs.readFileSync(path.join(root, 'assets', 'tool_icon.png'));
const icoBuf = await pngToIco(png);
const icoPath = path.join(root, 'build', 'generated.ico');
await fsp.writeFile(icoPath, icoBuf);
console.log('png-to-ico size', icoBuf.length);
const b = path.join(root, 'build', 'icotest_generated.exe');
await fsp.copyFile(src, b);
await runRcedit(b, icoPath);
console.log('generated ico ->', fs.statSync(b).size);
