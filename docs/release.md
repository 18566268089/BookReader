# 拾页发布与升级

## 发布目标

默认使用 Git 远端对应的公开仓库 [18566268089/BookReader](https://github.com/18566268089/BookReader)。发布前检查仓库可见性并确认已推送目标提交。私有备份库与发布库完全分开。更换发布仓库时同时更新 `web/release.mjs` 和 Android 的 `GithubService.java`。

## 正式签名

从 v0.3.0 起，公开发布会校验正式证书 SHA-256 指纹 `5f6c289e2dbffdf96fed5f6cbc84a4ae021bb9f58d50ea6e2572ead2eca7547f`。本地测试密钥可用于演练，无法通过生产发布检查。

两端共用长期维护的正式签名密钥。已有正式版本时必须继续使用对应的密钥。仅在首次发布、没有既有正式证书时，可在仓库外运行以下命令创建专用证书。密码在交互提示中输入。

```powershell
keytool -genkeypair -keystore "$HOME/BookReader-release.p12" -storetype PKCS12 -alias bookreader -keyalg RSA -keysize 3072 -validity 10000
```

妥善离线保管签名文件、别名与密码。不要上传到代码仓库。调试证书只用来生成本地测试 APK。正式证书与调试证书不同，第一次迁移请先确认完整备份可以恢复，不能直接覆盖原调试版。

| 本地环境变量 | GitHub 环境 `release` 的 Secret | 值 |
|---|---|---|
| `BOOKREADER_KEYSTORE` | `BOOKREADER_KEYSTORE_BASE64` | 本地为绝对路径，云端为同一文件的 Base64 内容 |
| `BOOKREADER_KEY_ALIAS` | 同名 | 证书别名 |
| `BOOKREADER_STORE_PASSWORD` | 同名 | 密钥库密码 |
| `BOOKREADER_KEY_PASSWORD` | 同名 | 密钥密码，PKCS12 通常与库密码一致 |

在本地 PowerShell 会话中设置，不要在命令中写明文密码。示例适用于上述新建的 PKCS12。

```powershell
$env:BOOKREADER_KEYSTORE = Join-Path $HOME 'BookReader-release.p12'
$env:BOOKREADER_KEY_ALIAS = 'bookreader'
$secret = Read-Host '签名密码' -AsSecureString
$env:BOOKREADER_STORE_PASSWORD = [System.Net.NetworkCredential]::new('', $secret).Password
$env:BOOKREADER_KEY_PASSWORD = $env:BOOKREADER_STORE_PASSWORD
npm.cmd run release:local
```

已在 Windows 本机用 DPAPI 保存密码的维护者，可在原 Windows 用户下使用以下命令代替手动输入。换机或重装前请在密码管理器中另外备份密钥库密码并离线保管签名库，单独复制 DPAPI 文件不足以在新系统上恢复。

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'BookReader\Signing'
$env:BOOKREADER_KEYSTORE = Join-Path $dir 'BookReader-release.p12'
$env:BOOKREADER_KEY_ALIAS = 'bookreader'
$secure = Get-Content -LiteralPath (Join-Path $dir 'password.dpapi') -Raw | ConvertTo-SecureString
$env:BOOKREADER_STORE_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
$env:BOOKREADER_KEY_PASSWORD = $env:BOOKREADER_STORE_PASSWORD
npm.cmd run release:local
```

## 每次发版

1. 提高 `android/app/build.gradle` 的 versionCode，并保持 versionName、`package.json` 的 version 和 `web/release.mjs` 的 version 一致。正式版本号为三段数字。
2. 运行 `npm test`、`npm run test:ui` 和 `npm run release:local`。本地构建也可通过 `Release-APK.cmd` 执行。脚本检查版本、测试、编译 Release、验证正式签名、打 Windows 便携包并生成签名。请在正式签名的测试设备上做升级回归。
3. 将本次代码、工作流及测试提交并推送到发布仓库。首次提交前检查暂存区，排除密钥、备份和本地配置。
4. 在下列两条发布路径中任选一种，避免同一版本重复发布。

**本地自动发布**。在同一个会话提供发布仓库的 `GH_TOKEN`，授予该仓库 Contents 读写权限。运行 `npm run release:publish` 或 `Publish-APK.cmd`。脚本只接受干净工作区和远端已有的提交。成功时由 GitHub 创建对应的版本标签。完成后关闭会话。

**GitHub Actions 自动发布**。设置仓库的 `release` 环境与上表四项 Secrets，允许工作流写入 Contents。建议限制受信任的发布标签及手动触发分支，并保护这些引用。推送与项目版本一致的 `vX.Y.Z` 标签，或在 Actions 的 Android release 中手动运行。工作流以当前提交运行界面、单元测试、签名构建与上传，使用自动提供的 GitHub Token。云端不使用本地发布令牌。

两个入口都先建立草稿，上传 APK、APK 的 SHA-256 文件、Windows ZIP 及 ZIP 的独立签名，逐个核对 GitHub 返回的长度和摘要后才公开发布。上传中断时检查 Releases 中同版本草稿，处理后再重跑。不要用演练包或未签名包补发。

## 升级和回滚

- Android 只有已正式签名的同包名、同证书且 versionCode 更高的 APK 能作为正式更新。需要回滚时，将修复版以更高版本号重新发布。
- Windows ZIP 需要 Node.js 22 及以上。首次从可信的 Releases 下载，解压到可写目录，运行 `Start-BookReader.cmd`。后续更新使用随首版安装的签名公钥验证，在 `.updates` 下分目录安装。退出旧服务后再启动生效。若启动失败，关闭服务后将 `.updates/current` 改名为 `current.disabled`，再从原目录启动可返回初装版本。
- 当检测不到版本时，请检查是否有已公开的稳定 Release、标签格式、附件名称和摘要。草稿、预发布和仅有 Git 标签的版本不会作为稳定更新。
