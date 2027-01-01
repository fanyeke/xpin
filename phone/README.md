# Neko Echo 安卓录音模块

`phone/` 只保留安卓原生录音模块（Kotlin）和它的单测：分段录音、VAD 切段、保活自查与引导、原音回放、本机录音管理，以及向配对电脑上传的队列。旧的 React Native / iOS 工程与 JS 界面已移除，应用当前没有启动 Activity，不能作为整机 App 安装运行。

## 目录

- `android/app/src/main/java/com/xpin/recording/` — 录音、VAD、保活、回放、队列与配对的原生实现
- `android/app/src/test/java/com/xpin/recording/` — JVM 单测（真实 SQLite、MockWebServer、桌面 ONNX Runtime）
- `android/app/src/main/assets/` — `silero_vad.onnx`（VAD 模型）与 `oem-guides.json`（保活引导数据）
- `android/app/src/main/res/` — 双猫图标、通知图标与主题色
- `scripts/fetch-vad-model.sh` — 缺少 VAD 资产时重新下载 `silero_vad.onnx`

## 单测

在 `phone/android/` 下跑，需要 JDK 17（这台 Mac 用 Homebrew 的 `openjdk@17`）和 Android SDK：

```sh
cd phone/android
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME="$HOME/Library/Android/sdk" \
./gradlew --offline testDebugUnitTest
```

Gradle 工程不依赖 Node、npm 或 React Native：`settings.gradle` 只 `include ':app'`，不再引入 `@react-native/gradle-plugin`，也不再从 `phone/node_modules` 解析任务。

## 保活引导数据

仓库根的 `compat/oem-guides.json` 是维护入口。改了它之后要把同一份复制到 `android/app/src/main/assets/oem-guides.json`（两份内容必须一致，`BrandResolverTest` 会校验随包数据能解析出全部品牌）。
