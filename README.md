# 拾页 · BookReader

面向 Windows 浏览器和 Android 的电子阅读器。当前 Android 版本：0.2.7。

## 启动与构建

| 操作 | 项目根目录入口 |
|---|---|
| Windows 阅读器 | `Start-BookReader.cmd` |
| 手机界面预览 | `Start-BookReader-Mobile.cmd` |
| 重启手机预览服务 | `Restart-BookReader-Mobile.cmd` |
| 检查 Android 构建环境 | `Check-Android-Environment.cmd` |
| 构建 APK | `Build-APK.cmd` |
| 准备缺失的 Android 工具 | `Setup-Android.cmd` |
| 使用 HTTP/Mixed 代理准备工具 | `Setup-Android-Proxy.cmd` |
| 将项目内工具迁移到 C 盘 | `Move-Android-Tools.cmd` |

需要 Node.js 22 或更新版本。Windows 界面通过本地服务打开，不要直接双击 `web/index.html`。默认地址为 `http://127.0.0.1:4173`。手机预览模拟屏幕尺寸及网页功能，不需要 Android 模拟器；原生按键、系统栏等行为仍需手机验证。

## 阅读功能

- 导入 TXT 和无 DRM 的文本 EPUB；支持 UTF-8、UTF-16、GB18030 文本。PDF、图片书和复杂 EPUB 排版暂不支持。
- 书库、收藏、阅读进度、书签、笔记、搜索及 TXT/EPUB 导出。
- 字体、字号、行距、阅读宽度、主题和亮度设置，以及设备支持的文字朗读。
- 连续滚动和整屏分页。整屏模式禁止上下拖动，支持左右滑动、两侧点击、翻页按钮、键盘和滑动过渡动画。
- 默认沉浸阅读。迷你顶栏显示返回键和章节名，迷你底栏显示进度、时间和电量；点击中心以浮层展开或收起完整工具栏，正文位置不变。
- Android 沉浸阅读时，音量上键翻上一页，音量下键翻下一页；展开工具栏或弹窗后调节音量。长按不会连续跳页。
- 显示时统一段首缩进，避免 TXT 原有空格和阅读器缩进叠加；不会改写保存的原文。

## 在线阅读与书城

在“链接导入”粘贴小说目录链接，解析后可直接“在线阅读”，正文按章加载，也可选择章节范围离线下载。读过的章节自动保存在本地。后台下载不阻止阅读；输入新链接前，正在运行的下载需先暂停。

当前章加载后，后台顺序预缓存后续三个章节，跳过已缓存章节。跳章会调整范围，打开正在缓存的章节会复用请求。离开阅读、应用隐藏或离线下载运行时停止启动后续预缓存；回到阅读或网络恢复时重新检查。预缓存错误不打断当前阅读。

“书城”支持按书名或作者搜索已添加的静态网站书源。书源可编辑、启停、删除和调整优先级；结果可加入书库或直接在线阅读。高级设置支持搜索 URL 模板（用 `{keyword}` 表示关键词）和结果、目录、正文的 CSS 选择器。

自动搜索支持站内 GET 表单和独立搜索页面；没有入口时匹配所填静态页面中的书籍链接。不同网站没有统一接口，纯 POST、验证码、登录和动态脚本搜索暂不通用支持。速读谷有内置搜索适配，需输入完整书名；已有自定义搜索链接优先于内置规则。

在线书籍的正文搜索及 TXT/EPUB 导出仅包含已加载章节；全量 JSON 备份包含目录、已加载正文、阅读记录和书源设置。卸载应用或清除应用数据会删除本地书库，请定期备份。

## 抓取失败排查

- 连接重置、超时或 HTTP 错误发生在读取页面阶段，修改 CSS 选择器不能解决。先在同一手机浏览器打开失败地址进行对比。
- Android 请求保留本应用取得的会话 Cookie，并对部分瞬时连接错误执行有界重试；不会读取外部浏览器 Cookie、绕过证书验证或执行网站脚本。
- “未识别正文”时，点击“查看失败页面”检查实际失败分页，并按需导出诊断。诊断包含页面 HTML，分享前自行检查内容。
- 已兼容速读谷带结束标记的短尾页；这不代表所有站点的空页或动态内容均可读取。
- 网站改版可能需要更新解析规则。仅抓取有权访问和保存的内容。

## Android 编译工具

当前机器配置记录在 `android-build.local.json`，SDK 路径同时写入 `android/local.properties`。

| 工具 | 当前安装或缓存位置 |
|---|---|
| JDK 21 | `C:\Users\MSI\AppData\Local\AndroidTools\jdk-21` |
| Android SDK | `C:\Users\MSI\AppData\Local\AndroidTools\android-sdk` |
| Gradle 8.11.1 | `.tools/gradle-8.11.1` |
| 已验证可离线构建的依赖缓存 | `.tools/build-gradle-home` |

SDK 需要 Platform 35 和 Build-Tools 35.0.0；项目使用 Android Gradle 插件 8.9.1。JDK/SDK 已迁移到 C 盘，原 `.tools/jdk-21` 和 `.tools/android-sdk` 为兼容目录链接，其他项目可能仍依赖这些旧路径，请勿删除其目标。

迁移脚本配置当前用户的 `JAVA_HOME`、`ANDROID_HOME`、`ANDROID_SDK_ROOT` 和 PATH。修改后需彻底重开 Codex、终端等程序。AGP 由 Gradle 加载，不加入 PATH。

常规构建：

```powershell
npm run android:build
```

使用已准备的项目缓存离线构建：

```powershell
node scripts/sync-android.mjs
$env:GRADLE_USER_HOME = Join-Path (Get-Location) '.tools\build-gradle-home'
$env:GRADLE_OPTS = '-Dorg.gradle.native=false -Dorg.gradle.vfs.watch=false'
$env:JAVA_HOME = 'C:\Users\MSI\AppData\Local\AndroidTools\jdk-21'
$env:ANDROID_USER_HOME = Join-Path (Get-Location) '.tools\android-user-home'
& .\.tools\gradle-8.11.1\bin\gradle.bat -p android assembleDebug --offline --no-daemon --console=plain
```

构建脚本会同步 `web/` 到 Android assets。直接运行 Gradle 或在 Android Studio 构建前，也应先运行同步脚本。保留的安装包为 `dist/BookReader-debug.apk` 和 `dist/BookReader-0.2.7-debug.apk`。覆盖安装通常可保留本地书库；不要先卸载旧应用。

本机的 `.tools/android-user-home` 保存原调试签名的副本，用于受限环境下避免写入用户目录的签名锁文件。它与原安装包签名一致，属于需保留的本地构建材料；不要删除或公开其中的签名文件。

## 转换与验证

```powershell
npm run convert -- 输入.txt 输出.epub
npm run convert -- 输入.epub 输出.txt
npm test
npm run test:ui
```

转换不会覆盖已有输出文件。离线测试覆盖文本解析、EPUB、网络限制、后台下载、在线阅读、分页、书源、预缓存和部分原生策略。浏览器测试需要可运行的 Chromium 环境；真实网站连通性、手机输入法、原生按键和视觉效果仍需实机验收。

## 目录

```text
web/       阅读器界面、业务逻辑、手机预览
android/   Android 原生外壳与 Gradle 配置
scripts/   启动、转换、构建、工具安装和迁移脚本
tests/     自动化测试及合成测试样例
dist/      当前安装包
.tools/    构建工具、离线依赖缓存及兼容目录链接
```

旧安装包、临时章节诊断、安装归档、解压暂存和重复构建产物可清理。不要删除共享工具、离线依赖缓存、签名材料或用户自行导出的书籍和备份。
