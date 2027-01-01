# Electron 单文件生成器

一个面向 Windows 的绿色单文件桌面程序生成器。选择包含 `index.html` 或 `main.js` 的前端目录，配置程序信息、图标与窗口行为后，可一键生成无需安装依赖、可直接双击运行的 EXE。工具本体同样是单文件 EXE。

整个项目使用 Node.js / Electron / Rust 实现，不再依赖 Python。

## 功能特性

- **入口兼容**：优先支持前端目录自带的 `main.js` 作为 Electron 主进程入口；没有 `main.js` 时加载 `index.html`。
- **测试运行**：不打包，直接按当前配置运行目标项目，便于调试。
- **图标自动识别**：从 `index.html` 的 `link rel="icon"`、`manifest.json`、常见目录与文件名中自动查找图标，也支持手动指定。
- **窗口配置**：普通窗口、最大化、全屏、无边框；尺寸范围 320×240 到 3840×2160。
- **缩放限制**：允许调整、禁止调整宽度、禁止调整高度、禁止调整宽高。
- **程序信息**：程序名称、公司名称、图标、PE 版本信息与 manifest；生成程序的 `FileVersion` / `ProductVersion` 自动采用 `年.月.日.总编译次数` 格式（如 `2026.12.31.9`）。
- **配置记忆**：生成时把当前配置保存到源码目录的 `build.conf`，下次选择该目录自动读取并恢复。
- **工具界面**：自绘标题栏、圆角边框、置顶切换按钮、明暗主题切换、程序内无边框结果弹窗。
- **启动优化**：采用缓存式启动器，首次运行解压，后续从本地缓存直接启动，二次启动约 0.2～0.3 秒。
- **首次启动画面**：首次运行解压期间显示无边框圆角启动画面（程序图标、程序名、解压进度百分比），解压完成后切换为“正在启动程序…”，待主窗口出现自动关闭；二次及以后秒开，不显示启动画面。
- **体积精简**：只保留 `en-US.pak` 与 `zh-CN.pak` 两个语言包，其余 53 个语言包在打包前剔除，显著减小 EXE 与缓存占用。
- **双版本输出**：底部提供“生成绿色版”和“生成安装包版”两个按钮。绿色版双击直接运行；安装包版运行后显示安装向导（选择目录 → 复制文件进度 → 创建快捷方式 → 完成），并创建桌面与开始菜单快捷方式。

## 目录结构

```text
.
├── assets/                          # 工具图标资源
├── electron-tool/
│   ├── app/                         # 工具主程序源码
│   │   ├── main.js                  # Electron 主进程：窗口、IPC、测试运行、对话框
│   │   ├── renderer.js              # 渲染进程 UI 逻辑
│   │   ├── index.html / styles.css  # 界面结构与样式
│   │   ├── preload.js               # 主进程与渲染进程的安全 API 桥接
│   │   ├── builder.mjs              # 单文件生成核心逻辑
│   │   ├── detect-icon.js           # 图标自动识别
│   │   ├── resources.js             # 开发与打包环境下的资源路径解析
│   │   └── resources/
│   │       ├── generated-main.js    # 生成程序统一主进程入口模板
│   │       └── launcher.exe         # Rust 编译的缓存启动器（小体积，已入库）
│   ├── build/                       # 构建、开发、自测脚本
│   ├── launcher/                    # Rust 缓存启动器源码
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs              # 缓存解压与启动 electron.exe
│   │       └── splash.rs            # 首次启动画面（纯 Win32 GDI 绘制）
│   ├── runtime/                     # 开发用 Electron 运行时（gitignore）
│   └── package.json
├── templates/                       # 打包依赖模板
│   ├── electron_app/                # 生成程序的基础 app 模板
│   ├── electron_app.zip             # Electron 38.2.0 运行环境（gitignore，本地必需）
│   ├── 7zSD.sfx                     # 旧版 SFX 模块（gitignore）
│   ├── manifest.bin                 # 写入 EXE 的 manifest（gitignore，本地必需）
│   ├── version_blob.bin             # 版本信息残留文件（gitignore）
│   └── tools/7z.exe / 7z.dll        # 7-Zip 命令行工具（gitignore，本地必需）
├── src/                             # 早期 Python 版源码，仅作历史参考
├── output/                          # 最终交付 EXE（gitignore）
├── build/                           # 构建中间产物与自测输出（gitignore）
├── .gitignore
├── .gitattributes
└── README.md
```

## 环境准备

### 必需

- Windows 10/11 x64
- Node.js 22 或更高版本
- npm
- 以下大体积二进制文件已保留在本地，但因 `.gitignore` 规则不会进入仓库。克隆或在另一台机器还原项目后，需要把这些文件放回 `templates/` 对应位置：

```text
templates/electron_app.zip
templates/manifest.bin
templates/tools/7z.exe
templates/tools/7z.dll
```

可选（旧构建路径会用到，当前缓存启动器方案不再依赖）：`templates/7zSD.sfx`、`templates/version_blob.bin`、`templates/launcher.exe`。

### 仅在修改启动器时需要

- Rust 工具链（MSVC 目标）。`launcher/.cargo/config.toml` 已开启 `+crt-static`，编译出的启动器静态链接 CRT，不依赖 `VCRUNTIME140.dll` 或 VC++ Redistributable。
- 如果本机没有安装 MSVC 链接器（`link.exe` 不可用），也可以使用 GNU 目标编译，自带 `rust-lld` 即可链接，产物仅依赖 Windows 系统自带 DLL（`user32.dll`、`gdi32.dll`、`shell32.dll`、`msvcrt.dll` 等）：

```bash
# MSVC 目标（推荐，需安装 Visual Studio C++ 生成工具）
cargo build --release --manifest-path electron-tool/launcher/Cargo.toml
cp electron-tool/launcher/target/release/singlefile-launcher.exe electron-tool/app/resources/launcher.exe

# 或 GNU 目标（无需 MSVC）
cargo +stable-x86_64-pc-windows-gnu build --release --target x86_64-pc-windows-gnu --manifest-path electron-tool/launcher/Cargo.toml
cp electron-tool/launcher/target/x86_64-pc-windows-gnu/release/singlefile-launcher.exe electron-tool/app/resources/launcher.exe
```

`electron-tool/app/resources/launcher.exe` 已入库，普通二次开发无需重新编译。重新编译时不要移除 `.cargo/config.toml`，否则启动器会重新引入 VC++ 运行库依赖。

## 开发运行

```bash
cd electron-tool
npm install
npm run dev
```

`npm run dev` 会检查并解压 Electron 运行环境到 `electron-tool/runtime/`，把 `app/` 与 `node_modules/` 复制进去，然后启动工具窗口。

## 构建工具 EXE

```bash
cd electron-tool
npm run build
```

产物输出到：

```text
output/Electron打包工具-年.月.日.总编译次数.exe
```

例如 `Electron打包工具-2026.12.31.1.exe`；编译次数保存在项目根目录的 `.build-count`（已 gitignore），每成功构建一次递增。

构建过程会：

1. 解压内置 Electron 运行环境，并剔除多余语言包（仅保留 `en-US.pak`、`zh-CN.pak`）；
2. 写入工具应用源码、依赖与内置资源；
3. 用 rcedit 写入图标、版本信息和 manifest；
4. 用 7-Zip 生成 Deflate 压缩的 ZIP 载荷；
5. 把 ZIP 载荷追加到 Rust 启动器之后，写成单文件 EXE。

## 使用流程

1. 点击“选择目录”，选择含 `index.html` 或 `main.js` 的前端项目根目录。
2. 在“程序信息”中确认程序名称、公司；图标会自动识别，也可手动选择。
3. 设置窗口模式、窗口大小与缩放限制。
4. 可先点击“测试运行”验证效果，不生成文件。
5. 点击“生成绿色版”或“生成安装包版”，并选择保存路径。未手动填写输出路径时，安装包版默认命名为 `<程序名>_安装包.exe`。
6. 生成完成后，程序内会弹出无边框结果卡片。

### 配置记忆（build.conf）

- 点击生成（绿色版或安装包版）时，会把当前配置写入所选源码目录下的 `build.conf`（UTF-8 JSON），包含：程序名称、公司名称、图标路径、窗口模式、窗口宽高、窗口调整方式、输出路径、总编译次数 `buildCount`。
- 下次再选择该源码目录时会自动读取 `build.conf` 并恢复以上配置（窗口模式/调整方式高亮、输入框回填、图标预览恢复），同时把其中的 `buildCount` 合并进本地累计计数（只增不减），即使换电脑或本地计数丢失也能接着递增；日志区会提示“已读取源码目录中的 build.conf，恢复上次配置”。
- 若 `build.conf` 中记录的图标文件已不存在，则回退为自动识别图标；目录中没有 `build.conf` 时沿用原有默认行为。
- `build.conf` 只是纯文本配置，可手动编辑或删除；打包时它会被一并复制进生成程序的 `frontend` 目录，不影响运行。

### 生成程序的版本号

- 每次点击“生成绿色版”或“生成安装包版”，都会递增总编译次数，并把生成 EXE 的文件版本（`FileVersion` / `ProductVersion`）设置为 `年.月.日.总编译次数`，例如 `2026.12.31.9`，在 Windows 资源管理器“属性 → 详细信息”中可见。
- 计数由 `electron-tool/app/build-count.js` 统一管理：开发环境下与项目根目录 `.build-count` 共用；打包后的单文件工具在 `%LOCALAPPDATA%\ElectronSingleFileBuilder\build-count` 保存累计次数，同时每次生成都会把本次 `buildCount` 写入源码目录的 `build.conf`，保证关闭重开、换电脑后仍继续递增，并与工具自身文件名的编译计数保持同步。

## 生成程序的运行原理

生成时会在 Electron 运行时的 `resources/app/` 下写入：

```text
resources/app/
├── main.js        # 来自 generated-main.js
├── package.json   # 指向 main.js
├── config.json    # 窗口模式、尺寸、缩放限制等配置
├── icon.ico
└── frontend/      # 用户选择的前端目录原样复制
```

`generated-main.js` 的行为：

- **安装包版**（运行时根目录存在 `launcher-config.json` 且 `mode` 为 `install`）：
  - 打开无边框安装向导窗口（标题栏可拖动，右上角可关闭）：
    1. **欢迎页**：显示程序图标、名称与默认安装位置（`%LOCALAPPDATA%\Programs\<程序名>`），可通过“更改目录”选择其他位置；
    2. **安装进度页**：依次展示“准备安装环境 → 复制程序文件 → 创建快捷方式 → 完成安装”四个步骤，并实时显示总体百分比、已复制大小与当前文件；
    3. **完成页**：显示安装位置，可勾选“立即运行”后点击“完成”启动已安装程序；
    4. **错误页**：安装失败时展示原因，可重试或关闭。
  - 复制运行时跳过 `.launcher-ready`、`launcher-config.json`、`default_app.asar`；大文件使用流式复制以计算进度；
  - 通过系统自带的 PowerShell `WScript.Shell` 创建桌面快捷方式与开始菜单快捷方式（开始菜单按公司名分目录）；
  - 支持用环境变量 `SINGLEFILE_INSTALL_DIR` 指定安装目录并跳过向导直接静默安装，便于批量部署。
- **绿色版有 `frontend/main.js`**：切换工作目录到 `frontend/` 并 `require` 它，由用户的 `main.js` 接管主进程；
- **绿色版没有 `main.js`**：按 `config.json` 创建 `BrowserWindow` 并加载 `frontend/index.html`；
- 应用窗口关闭时退出进程。

生成后的 EXE 结构为：

```text
Rust 缓存启动器 + ZIP 载荷
```

`launcher-config.json` 位于运行时根目录，用于区分绿色版与安装包版；启动器只负责解压到缓存并启动 `electron.exe`，安装逻辑由 `generated-main.js` 完成。

首次运行时，启动器把载荷解压到 `%LOCALAPPDATA%\SingleFileLauncher\<文件指纹>\`，并写入 `.launcher-ready` 标记；之后启动直接复用缓存中的 `electron.exe`。启动器会清除 `ELECTRON_RUN_AS_NODE`，避免被父进程环境变量影响，并自动清理 30 天未使用的旧缓存。

首次解压期间，启动器会用纯 Win32 GDI 绘制一个居中的无边框圆角启动画面（`launcher/src/splash.rs`）：从自身 exe 提取图标，显示“正在启动”、程序名、按解压字节数计算的进度条与百分比；解压过程中持续处理窗口消息避免“未响应”，解压完成后显示“正在启动程序…”，并通过枚举子进程可见窗口等待主窗口出现（最多 8 秒）后自动关闭，启动画面不占任务栏、不可手动关闭。缓存命中时不创建启动画面，保持秒开体验。

## 调试与自测

- 启动器日志：设置环境变量 `SINGLEFILE_LAUNCHER_DEBUG=1`，日志写入 `%TEMP%\singlefile-launcher.log`。
- 打包自检脚本：
  - `electron-tool/build/selftest.mjs`
  - `electron-tool/build/selftest-mainjs.mjs`
  - `electron-tool/build/repro-build.mjs`
- 注意：如果当前 shell 中存在 `ELECTRON_RUN_AS_NODE=1`，Electron 会按 Node 模式运行并立即退出。测试前请清除该变量。

## Git 与自动同步

- 主分支：`main`
- 远程仓库：`https://github.com/zhaishuaigan/electron-single-file-generator.git`
- 本地 `.git/hooks/post-commit` 会在每次提交后自动执行 `git push origin HEAD:main`，非强制推送。
- 该钩子位于 `.git/hooks/`，不会随仓库分发；在新克隆的仓库中需要重新安装。
- 大体积构建依赖与生成产物不入库，详见 `.gitignore`。

## 常见问题

**首次启动为什么还要几秒？**
单文件 EXE 需要把运行时解压到本地缓存，这是首次启动的必要成本；之后启动直接复用缓存。

**生成时提示磁盘空间不足怎么办？**
清理磁盘空间后重试。`builder.mjs` 会校验解压后的 `electron.exe` 大小，空间不足时会明确报错，避免生成损坏的 EXE。

**前端目录有 `main.js` 但没有 `index.html` 可以吗？**
可以。目录校验接受 `index.html` 或 `main.js` 任一存在。

**测试运行看不到窗口？**
当前实现已使用 `windowsHide: false`，并在 `ready-to-show` 时主动 `show()` 与 `focus()`。若自行改动主进程，请保留这些行为。

**换一台电脑打开工具时提示缺少 `VCRUNTIME140.dll`？**
这是旧版 Rust 启动器动态链接 MSVC 运行库导致的。当前启动器已通过 `.cargo/config.toml` 静态链接 CRT，工具 EXE 与生成程序都不需要安装 VC++ Redistributable。若自行重新编译启动器，请保留该配置。

**安装包版安装到哪里？如何卸载？**
运行安装包版会打开安装向导，默认安装到 `%LOCALAPPDATA%\Programs\<程序名>`，欢迎页可点击“更改目录”自选位置。安装过程会显示四个步骤和实时进度，完成后创建桌面快捷方式和开始菜单快捷方式（有公司名时位于“开始菜单 → 程序 → 公司名”下），并可勾选“立即运行”启动程序。当前暂未内置自动卸载程序，卸载时删除安装目录及对应快捷方式即可。

**安装包版可以静默安装吗？**
可以。设置环境变量 `SINGLEFILE_INSTALL_DIR` 为目标目录后运行安装包，会跳过安装向导直接静默安装并启动程序。
