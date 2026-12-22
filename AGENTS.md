# 拾页 · BookReader

面向 Windows 浏览器和 Android 的中文电子阅读器，支持本地导入、在线阅读和离线缓存。功能与启动说明见 `README.md`。

- `web/` 是阅读器源码，`android/` 是原生壳，`scripts/` 是启动和构建脚本，`tests/` 是回归测试。不要直接改同步生成的 Android 网页资源。
- Node.js 22 及以上，原生 Java 17，Android SDK 35。版本以 `package.json`、`android/app/build.gradle` 和 `scripts/build-apk.mjs` 为准。
- 用中文说明改动，引用相对路径和行号。运行 `npm test`，界面改动另跑 `npm run test:ui`。报告实际结果和可复现步骤，注明未做的真机验证。架构决策用 ADR 记录。

## 每次修改后自动打包并正式发布

用户已授权每次完成本项目修改后自动打包并发布到 `18566268089/BookReader` 的 GitHub Releases，无需再次询问。按一次完成的任务发布一版。用户另有要求时按当次要求执行。

1. 先运行 `git fetch origin --tags` 和 `npm run release:prepare`。未指定新版本时自动递增补丁号和 Android 版本码。保留用户指定的更高版本。
2. 运行 `npm test`、`npm run test:ui` 和 `npm run android:build`。确认本次生成的 `dist/BookReader-debug.apk` 并提供链接。
3. 检查差异，仅提交本次任务相关文件，排除凭据、签名库、本地配置和用户数据。正常推送到 `origin/main`，由 GitHub Actions 签名发版。不要再并行推标签或运行本地发布。不要强推或覆盖他人的修改。
4. 跟踪工作流至结束，核验正式版标签对应的提交、四个附件、摘要、正式签名及更新识别。交付时提供公开版本页、正式 APK 和 Windows 包链接。发布失败先定位并重试，确实受阻时说明未完成的步骤，不能用旧包或调试包替代正式版。
