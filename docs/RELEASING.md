# 发布 Windows 安装包

桌面版本以 [`desktop/desktop.json`](../desktop/desktop.json) 为准，和内核版本独立。安装包只能在 Windows x64 上交付；GitHub Actions 的 `windows-latest` 负责构建和发布。

## 发布流程

1. 递增 `desktop/desktop.json` 的版本，例如 `2.1.13` → `2.1.14`。Windows 上也可以运行：
   ```powershell
   .\desktop\set-version.ps1
   ```
2. 在本机运行 `npm run check` 和受影响测试；安装包相关改动在 Windows 上运行 `desktop/test-installer.ps1`。
3. 提交并推送 `main`。
4. 二选一：
   - 推送版本 tag：`git tag v2.1.14 && git push origin v2.1.14`
   - 打开 GitHub → Actions → **Desktop release** → Run workflow，选择是否发布 Release。
5. 工作流执行：
   - Windows：`npm ci`、`build:offline`、安装 NSIS、`desktop/build-installer.ps1 -Rebuild`
   - Linux：`npm ci`、`build:web`、`desktop/package-shell.mjs --platform linux`、`desktop/stage-runtime.mjs --platform linux`
   - Android：Java 21、Android SDK、`apps/mobile` 安装 Capacitor、`./gradlew assembleDebug`
   - 三个构建完成后统一上传 `AllWeaveBuild-<版本>-windows-x64-setup.exe`、`*-linux-x64.tar.gz`、`*-android-debug.apk` 及各自的 `.sha256`
   - 创建或更新对应 `v<版本>` 的 GitHub Release
6. 在 Releases 页面下载对应平台产物，核对 SHA-256。

tag 必须和 `desktop.json` 版本一致；不一致时工作流直接失败，避免把新代码发布到旧版本号。

## 权限与设置

- 仓库 Actions 必须启用。
- 工作流使用 `GITHUB_TOKEN`，权限为 `contents: write`；不需要额外 PAT 来构建或发布。
- 如果推送包含 `.github/workflows/` 的提交使用 PAT，token 需要 `workflow` 权限。
- Release 资产包含安装包和同名 `.sha256`；安装包未签名，Windows SmartScreen 可能提示未知发布者。
- 首次发布前建议在 Windows 用户配置上运行 `desktop/test-installer.ps1`，验证安装、升级、版本检查和数据保留。

## 本地手工发布

Windows 上仍可直接构建：

```powershell
.\desktop\build-installer.ps1 -Version 2.1.14
```

输出：

```text
desktop/dist/AllWeaveBuild-2.1.14-windows-x64-setup.exe
desktop/dist/AllWeaveBuild-2.1.14-windows-x64-setup.exe.sha256
```

Linux 便携包可以在 Linux 上构建：

```bash
npm run build:web
node desktop/package-shell.mjs --platform linux --out desktop/dist/electron-linux
node desktop/stage-runtime.mjs --platform linux --npm-package "$(npm root -g)/npm"
```

Android APK 由 `apps/mobile` 的 Capacitor 工程在 CI 中构建；本地需要 Java 21、Android SDK 和 `./gradlew assembleDebug`。当前 APK 使用 debug 签名，正式分发前应配置 release keystore。
