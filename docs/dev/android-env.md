# 安卓开发环境与本机构建

写于 2026-12-29。记录 issue #13 在本机（Mac 27.3，Apple Silicon）装出来的安卓环境、每一步命令和踩到的坑。改环境后跑一次 `bash scripts/ci.sh` 确认没坏。

## 1. 版本矩阵

| 组件 | 版本 | 来源 |
| --- | --- | --- |
| JDK | OpenJDK 17.0.21.1 | `brew install openjdk@17`（formula，不是 cask） |
| Gradle | 9.4.1 | RN 模板的 wrapper |
| Android Gradle Plugin | 9.2.1 | RN 0.89.1 的 gradle-plugin |
| Kotlin | 2.3.21 | RN 0.89.1 的 gradle-plugin |
| Node | v26.13.1 | 本机 |
| npm | 11.20.0 | 本机 |
| React Native | 0.89.1（@react-native-community/cli 21.1.2） | `init` |
| React | 19.3.0 | `init` |
| compileSdk / targetSdk | 37 | `phone/android/build.gradle` |
| minSdk | 24 | 同上 |
| build-tools | 37.0.0（另有 AGP 自动装的 36.0.0） | SDK |
| NDK | 28.2.13676358 | SDK |
| CMake | 3.22.1 | SDK |
| platform-tools | 37.0.3 | SDK |
| cmdline-tools | 24.0.0（latest） | SDK |
| emulator | 37.3.10 | SDK |
| 系统镜像 | system-images;android-36;google_apis;arm64-v8a（rev 7） | SDK |
| AVD | `xpin-api36`（pixel_6，API 36，arm64-v8a，RAM 2G） | `avdmanager` |

SDK 装在 `$HOME/Library/Android/sdk`，共 9.2 GB（system-images 4.3G、ndk 2.8G、emulator 1.2G、build-tools 380M、platforms 286M、cmdline-tools 164M、cmake 94M、platform-tools 38M）。Gradle 依赖缓存 `~/.gradle` 3.0 GB，AVD `~/.android/avd/xpin-api36.avd` 1.8 GB。

## 2. 环境变量

不要写进 `~/.zshenv` 或 `~/.zshrc`，这台机器还有别的项目在用 shell。需要时在当前 shell 里：

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

- `scripts/ci.sh` 的 android 段自己按这个顺序找 JDK 和 SDK，不需要先 export。
- `phone/android/local.properties`（已 gitignore）里只写 `sdk.dir`；Gradle 不从它读 JAVA_HOME，JDK 只能走 `JAVA_HOME` 或 `gradle.properties` 的 `org.gradle.java.home`。
- 这台机器没把 JDK 注册到 `/Library/Java/JavaVirtualMachines`，所以 `/usr/libexec/java_home -v 17` 会报找不到 Java。要用它得先 `sudo ln -sfn /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk /Library/Java/JavaVirtualMachines/openjdk-17.jdk`。

## 3. 安装步骤

### 3.1 JDK 17

```sh
brew install openjdk@17
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
"$JAVA_HOME/bin/java" -version   # openjdk version "17.0.21.1"
```

`brew install --cask temurin@17`（或 `zulu@17`）会失败：cask 要用 `sudo installer` 装 pkg，非交互终端拿不到密码。formula 解到 `/opt/homebrew/Cellar/openjdk@17`，不需要 sudo。

### 3.2 Android SDK

```sh
SDK="$HOME/Library/Android/sdk"; mkdir -p "$SDK"
yes | sdkmanager --sdk_root="$SDK" --licenses
sdkmanager --sdk_root="$SDK" \
  "platform-tools" "platforms;android-36" "platforms;android-37.0" \
  "build-tools;37.0.0" "emulator" \
  "system-images;android-36;google_apis;arm64-v8a" \
  "ndk;28.2.13676358" "cmake;3.22.1" "cmdline-tools;latest"
```

- SDK 级别以 `phone/android/build.gradle` 的 `compileSdkVersion` 为准。RN 0.89.1 模板是 37，对应包名 `platforms;android-37.0`（37 有小版本 37.0 / 37.1 / 37.2，仓库里没有不带小版本的 `platforms;android-37`）。
- 系统镜像没有 android-37 的 arm64 google_apis，模拟器就停在 android-36；compileSdk 与模拟器 API 不需要一致。
- NDK 和 CMake 不能省：模板 `newArchEnabled=true`，app 会编 Fabric 代码生成的 C++。
- Homebrew 的 `/opt/homebrew/bin/sdkmanager`、`avdmanager`（来自 android-commandlinetools）只认自己那份 SDK（`/opt/homebrew/share/android-commandlinetools`，里面有 android-34 镜像），`avdmanager` 忽略 `ANDROID_HOME`。在 `$SDK` 里装上 `cmdline-tools;latest` 之后，一律用 `$SDK/cmdline-tools/latest/bin/` 下的命令。

### 3.3 创建 AVD

```sh
"$SDK/cmdline-tools/latest/bin/avdmanager" create avd -n xpin-api36 \
  -k "system-images;android-36;google_apis;arm64-v8a" -d pixel_6
```

用 Homebrew 的 `avdmanager` 会报 `Error: Package path is not valid. Valid system image paths are: system-images;android-34;...`，原因同上。

### 3.4 local.properties

```sh
echo "sdk.dir=$HOME/Library/Android/sdk" > phone/android/local.properties
```

## 4. 构建、启动与模拟器

```sh
# 编译 debug APK
cd phone/android && ./gradlew assembleDebug
# 产物 phone/android/app/build/outputs/apk/debug/app-debug.apk

# 模拟器（后台跑，要停就 adb emu kill）
"$ANDROID_HOME/emulator/emulator" -avd xpin-api36 \
  -no-audio -no-boot-anim -no-window -no-snapshot -gpu swiftshader_indirect &
adb wait-for-device
adb shell getprop sys.boot_completed          # 输出 1 才算启动完成

# Metro 与装包启动（Metro 已在跑时加 --no-packager）
cd phone
npx react-native start &
npx react-native run-android --no-packager

# 验证 App 真的起来了
adb shell dumpsys activity activities | grep -i xpin
adb exec-out screencap -p > /tmp/xpin-first.png
```

实测耗时（Apple Silicon，首次）：Gradle wrapper 启动 26 s；`assembleDebug` 5 分 12 秒（含下载依赖，APK 124 MB）；`run-android` 增量构建 8 s（`.gradle` 缓存已热）；模拟器冷启动到 `sys.boot_completed=1` 约 30 s。

## 5. 推送凭据

全局钥匙串里是另一个 GitHub 账号，直接 `git push` 会 `repository not found`。fetch / push 都要显式用 gh 的凭据：

```sh
git -c credential.helper= -c credential.helper='!gh auth git-credential' fetch origin main
git -c credential.helper= -c credential.helper='!gh auth git-credential' push -u origin <branch>
```

`gh` 自己的命令不受影响（`gh pr create`、`gh issue comment` 照常）。

## 6. 已知问题与限制

- 模拟器没有麦克风。`-no-audio` 只是不占用主机音频设备，AudioRecord 在模拟器上拿不到真实声音，v0.1.1 的采集与 VAD 必须真机验证。
- 前台服务、打断恢复、OEM 保活在模拟器上测不了（见 [04 文档第 8 节](../04-架构与技术拆解.md)）。
- 模拟器是 google_apis arm64-v8a 镜像，跑得起 Fabric 和 JNI，但不等于真机的厂商 ROM 行为。
- `./gradlew testDebugUnitTest` 现在真有单测：`phone/android/app/src/test/java/com/xpin/recording/` 下 194 个 `@Test`，`scripts/ci.sh` 的 android 段会真跑（缺 JDK 17 或 Android SDK 时判失败，不静默跳过）。
- 用 Homebrew 的 `avdmanager list avd` 会看到本机原有的 `jhs34`（android-34）报 Missing system image，那份 SDK 归 Homebrew 管，和本项目的 AVD 无关。
- RN 模板会带 iOS 工程（`phone/ios`），本项目只做安卓，iOS 那部分没验证过。

## 7. v0.1.1 的起点

- 工程结构：`phone/App.tsx` 是 L1 应用层入口，`phone/index.js` 注册组件名 `Xpin`；原生在 `phone/android/app/src/main/java/com/xpin/`（`MainActivity.kt`、`MainApplication.kt`）；版本与 SDK 级别集中在 `phone/android/build.gradle` 的 `ext` 块；包名 `com.xpin`。
- 加 Kotlin 模块：在 `phone/android/app/src/main/java/com/xpin/` 下按层建包（例如 `recording/`），`ReactContextBaseJavaModule` 子类 + `ReactPackage` 子类，然后在 `MainApplication.kt` 的 `PackageList(this).packages.apply { add(...) }` 里注册。新架构下走 TurboModule 需要 `codegenConfig`，起点可以先照旧桥接。
- 权限与前台服务：`phone/android/app/src/main/AndroidManifest.xml` 里补 `RECORD_AUDIO`、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MICROPHONE`、`POST_NOTIFICATIONS`，并声明 `foregroundServiceType="microphone"` 的 service；targetSdk 37 下必须声明类型并走 `startForeground`。
- 测试入口：`app:testDebugUnitTest`（无设备）跑 `app/src/test/java/com/xpin/recording/` 的 JVM 单测；`app:connectedDebugAndroidTest` 需要模拟器或真机，目前没有 `src/androidTest` 目录，instrumented 测试要手动开模拟器跑。`scripts/ci.sh` 只跑单测。`phone/android/app/build.gradle` 里的 `testImplementation` 有 junit、mockwebserver、sqlite-jdbc、org.json 与 onnxruntime。
