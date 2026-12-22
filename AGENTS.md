# 拾页 · BookReader

面向 Windows 浏览器和 Android 的中文电子阅读器，支持本地导入、在线阅读和离线缓存。功能与启动说明见 `README.md`。

- `web/` 是阅读器源码，`android/` 是原生壳，`scripts/` 是启动和构建脚本，`tests/` 是回归测试。不要直接改同步生成的 Android 网页资源。
- Node.js 22 及以上，原生 Java 17，Android SDK 35。版本以 `package.json`、`android/app/build.gradle` 和 `scripts/build-apk.mjs` 为准。
- 用中文说明改动，引用相对路径和行号。运行 `npm test`，界面改动另跑 `npm run test:ui`。报告实际结果和可复现步骤，注明未做的真机验证。架构决策用 ADR 记录。

## 每次修改后自动打包

每次完成本项目的修改后，交付前自动在项目根目录运行 `npm run android:build`，无需用户提醒。确认本次构建生成了 `dist/BookReader-debug.apk` 并提供链接。若构建失败，排查后重试，仍失败时说明原因，不能把旧包当作新包交付。
