# 发布签名

发布工作流在 `publish` job 里对**所有**发布资产生成签名与校验文件：

- `SHA256SUMS`：所有资产的 SHA-256。
- `<asset>.asc`：每个资产的 GPG 分离签名（Windows exe、Linux deb/rpm、Android apk、以及各 `.sha256`）。
- `SHA256SUMS.asc`：校验清单本身的签名。

签名步骤只在配置了仓库 secret 时执行；未配置时工作流仍会发布 `SHA256SUMS`，并在日志中明确提示“未签名”。

## 配置签名密钥

```bash
gpg --quick-generate-key "AllWeave Build Release Signing" rsa4096 sign 5y
gpg --armor --export-secret-keys "AllWeave Build Release Signing" | base64 -w0 > key.b64
gh secret set ALLWEAVE_GPG_PRIVATE_KEY --repo bigtinda/allweave-build < key.b64
gh secret set ALLWEAVE_GPG_PASSPHRASE --repo bigtinda/allweave-build   # 生成密钥时设置的密码
```

公钥已提交到 `site/allweave-build-release.asc`，指纹：

```
7211 E3CC 9A6E 5F01 D35E  D80C 0A87 16A4 152A 036D
```

私钥只能保存在 secret 中，不能入库。

## 校验

```bash
gpg --import allweave-build-release.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
gpg --verify AllWeaveBuild-<version>-linux-x86_64.rpm.asc AllWeaveBuild-<version>-linux-x86_64.rpm
```

## 原生签名的边界

- rpm/deb 目前是**分离 GPG 签名**，不是 `rpm --checksig`/`debsigs` 的原生包签名；安装时系统包管理器仍会显示“未签名”。需要原生签名时，在 CI 中补充 `rpm --addsign`/`debsigs` 并配置对应的 GPG 通行证方式。
- Windows Authenticode 需要购买代码签名证书（OV/EV 或 Azure Trusted Signing），无法用自签名替代。配置证书后可在 Windows job 用 `signtool sign /fd SHA256` 签 `AllWeaveBuild.exe` 和 setup.exe。
- Android 目前是 debug 签名。正式签名需要 release keystore（`ANDROID_KEYSTORE_BASE64`、别名与密码），并改用 `assembleRelease`。
- macOS 暂未构建，无签名/公证流程。
