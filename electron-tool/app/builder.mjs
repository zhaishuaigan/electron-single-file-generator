import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import buildCount from './build-count.js';

const VALID_RESIZE_MODES = new Set(['allow', 'lock_width', 'lock_height', 'lock_both']);
const VALID_WINDOW_MODES = new Set(['normal', 'maximized', 'fullscreen', 'frameless']);
const KEEP_LOCALES = new Set(['en-US.pak', 'zh-CN.pak']);

/** 只保留必要的语言包，减小单文件体积与首次解压后的缓存占用。 */
async function pruneLocales(runtime) {
  const localesDir = path.join(runtime, 'locales');
  if (!fs.existsSync(localesDir)) return;
  for (const name of await fsp.readdir(localesDir)) {
    if (!KEEP_LOCALES.has(name)) {
      await fsp.rm(path.join(localesDir, name), { force: true });
    }
  }
}

function runExe(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      windowsHide: true,
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${path.basename(exe)} 执行失败（代码 ${code}）：${(stderr || stdout).slice(-500)}`));
    });
  });
}

async function patchExe(exe, rceditExe, options) {
  const args = [exe];
  if (options.icon) args.push('--set-icon', options.icon);
  if (options.manifest) args.push('--application-manifest', options.manifest);
  for (const [key, value] of Object.entries(options.versionStrings || {})) {
    args.push('--set-version-string', key, String(value));
  }
  if (options.fileVersion) args.push('--set-file-version', options.fileVersion);
  if (options.productVersion) args.push('--set-product-version', options.productVersion);
  await runExe(rceditExe, args);
}

async function makeIcon(pngBuffer, defaultIconPath) {
  if (!pngBuffer || !pngBuffer.length) return fsp.readFile(defaultIconPath);
  const { default: pngToIco } = await import('png-to-ico');
  return pngToIco(pngBuffer);
}

function versionStrings(name, company, version) {
  return {
    CompanyName: company || '个人',
    FileDescription: `${name} - 绿色桌面程序`,
    FileVersion: version,
    InternalName: 'app',
    LegalCopyright: `Copyright © 2026 ${company || '个人'}`,
    OriginalFilename: 'app.exe',
    ProductName: name,
    ProductVersion: version,
  };
}

/**
 * 生成一个完全自包含的单文件 EXE（Electron 内置 Chromium + 7-Zip SFX）。
 * @param {object} options
 * @param {string} options.sourceDir 含 index.html 的前端目录
 * @param {string} options.outputPath 输出 EXE 路径
 * @param {string} options.appName 程序名称
 * @param {string} options.company 公司名称
 * @param {string} options.windowMode normal/maximized/fullscreen/frameless
 * @param {number} options.width 窗口宽度
 * @param {number} options.height 窗口高度
 * @param {string} options.resizeMode allow/lock_width/lock_height/lock_both
 * @param {Buffer|null} options.iconPng 已裁剪为正方形的 256x256 PNG 缓冲区
 * @param {object} options.resources 资源路径集合
 * @param {string} [options.buildType] green（绿色版）或 install（安装包版）
 * @param {function} log 日志回调
 */
export async function buildExe(options, log = () => {}) {
  const {
    sourceDir, outputPath, appName, company, windowMode, width, height,
    resizeMode, iconPng, resources, buildType = 'green',
  } = options;

  const hasIndex = fs.existsSync(path.join(sourceDir, 'index.html'));
  const hasMain = fs.existsSync(path.join(sourceDir, 'main.js'));
  if (!hasIndex && !hasMain) {
    throw new Error('目录中既未找到 index.html，也未找到 main.js，无法生成程序');
  }
  if (!resources.electronZip || !fs.existsSync(resources.electronZip)) throw new Error('缺少内置 Electron 运行环境');
  if (!resources.rcedit || !fs.existsSync(resources.rcedit)) throw new Error('缺少图标写入工具');
  if (!resources.launcher || !fs.existsSync(resources.launcher)) throw new Error('缺少单文件启动器');

  const resize = VALID_RESIZE_MODES.has(resizeMode) ? resizeMode : 'allow';
  const mode = VALID_WINDOW_MODES.has(windowMode) ? windowMode : 'normal';
  const config = {
    name: String(appName || '我的桌面程序'),
    company: String(company || ''),
    window_mode: mode,
    width: Number(width) || 1200,
    height: Number(height) || 800,
    resizable: resize !== 'lock_both',
    resize_mode: resize,
    entry: 'index.html',
  };

  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'electron-builder-'));
  try {
    log('正在展开内置运行环境...');
    const runtime = path.join(work, 'runtime');
    await fsp.mkdir(runtime, { recursive: true });
    await runExe(resources.sevenZip, ['x', resources.electronZip, `-o${runtime}`, '-y']);
    await pruneLocales(runtime);

    // 完整性校验：磁盘空间不足时 7z 可能静默截断文件，导致生成的 EXE 无法运行
    const electronExe = path.join(runtime, 'electron.exe');
    if (!fs.existsSync(electronExe)) {
      throw new Error('运行环境解压失败：缺少 electron.exe，请检查磁盘空间');
    }
    const electronSize = fs.statSync(electronExe).size;
    if (electronSize < 180 * 1024 * 1024) {
      throw new Error(
        `运行环境解压不完整：electron.exe 仅 ${(electronSize / 1024 / 1024).toFixed(0)} MB` +
        '（正常约 200 MB）。请清理磁盘空间后重试。'
      );
    }

    const appDir = path.join(runtime, 'resources', 'app');
    await fsp.mkdir(appDir, { recursive: true });
    // 用统一的主进程入口替换模板：它会检测 frontend/main.js 决定加载谁
    if (resources.generatedMain && fs.existsSync(resources.generatedMain)) {
      await fsp.copyFile(resources.generatedMain, path.join(appDir, 'main.js'));
    }
    await fsp.cp(sourceDir, path.join(appDir, 'frontend'), { recursive: true, force: true });
    await fsp.writeFile(path.join(appDir, 'config.json'), JSON.stringify(config, null, 2), 'utf8');
    if (fs.existsSync(path.join(sourceDir, 'main.js'))) {
      log('检测到 main.js，将由它作为程序主进程入口');
    } else {
      log('未检测到 main.js，将加载 index.html');
    }

    const version = buildCount.formatVersion(new Date(), options.buildCount);
    log(`正在生成图标并写入程序信息（文件版本 ${version}）...`);
    const icoBuffer = await makeIcon(iconPng, resources.defaultIcon);
    const icoPath = path.join(work, 'app.ico');
    await fsp.writeFile(icoPath, icoBuffer);
    await fsp.copyFile(icoPath, path.join(appDir, 'icon.ico'));

    const strings = versionStrings(config.name, config.company, version);
    await patchExe(electronExe, resources.rcedit, {
      icon: icoPath, versionStrings: strings,
      fileVersion: version, productVersion: version,
    });
    // rcedit 重写版本资源时可能有几百字节的尺寸变化；只在大幅缩小时判定为磁盘空间不足导致的截断
    const patchedSize = fs.statSync(electronExe).size;
    if (patchedSize < 180 * 1024 * 1024 || patchedSize < electronSize - 1024 * 1024) {
      throw new Error(
        `写入程序信息失败：electron.exe 由 ${electronSize} 字节缩小到 ${patchedSize} 字节` +
        `（${(electronSize / 1024 / 1024).toFixed(1)} MB → ${(patchedSize / 1024 / 1024).toFixed(1)} MB）。请清理磁盘空间后重试。`
      );
    }

    const launcher = path.join(work, 'launcher.exe');
    await fsp.copyFile(resources.launcher, launcher);
    await patchExe(launcher, resources.rcedit, {
      icon: icoPath, manifest: resources.manifest, versionStrings: strings,
      fileVersion: version, productVersion: version,
    });

    const isInstaller = String(buildType).toLowerCase() === 'install';
    await fsp.writeFile(
      path.join(runtime, 'launcher-config.json'),
      JSON.stringify({ mode: isInstaller ? 'install' : 'green', appName: config.name, company: config.company }, null, 2),
      'utf8'
    );

    log(
      isInstaller
        ? '正在压缩安装包版（运行后可选择安装目录并创建快捷方式）...'
        : '正在压缩绿色版（首次运行会解压到缓存，之后秒开）...'
    );
    const archive = path.join(work, 'payload.zip');
    await runExe(resources.sevenZip, ['a', '-tzip', '-mm=Deflate', '-mx=9', '-y', archive, '.'], { cwd: runtime });

    log('正在写出 EXE...');
    await fsp.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
    const launcherBuffer = await fsp.readFile(launcher);
    const archiveBuffer = await fsp.readFile(archive);
    await fsp.writeFile(outputPath, Buffer.concat([launcherBuffer, archiveBuffer]));
    return path.resolve(outputPath);
  } finally {
    await removeWorkDir(work);
  }
}

/** Windows 上文件可能短暂被占用，重试清理临时目录。 */
async function removeWorkDir(work) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await fsp.rm(work, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 5) {
        // 清理失败不影响生成结果，仅记录
        console.warn('临时目录清理失败:', error && error.message);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}
