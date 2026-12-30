# xpin — 仅用一部安卓手机做 24 小时人生上下文记录

状态（2026-12-30）：仓库已按 MIT 开源，Release [v0.1.9](https://github.com/fanyeke/xpin/releases/tag/v0.1.9) 附安卓安装包。v0.1.0–v0.1.9 十个版本与文档对齐已全部合并到 `main`（PR #14–#26），经过两轮独立审查与两轮端到端验收。测试数（main）：server 612、jest 242、Kotlin 235；本机 `bash scripts/ci.sh` 为门禁。第三轮修复（停止态核对等）见 issue #27。

## 是什么

参考云玦科技 AgentOS 的产品思路（差评硬件部 2026-06-02 视频《我主动走进楚门的世界生活了 7 天【X.PIN】》），用一台安卓手机替代智能手表做传感器，用家里的电脑跑 Agent 做分析，产出每日复盘卡片。

- 输入：手机麦克风（VAD 门控录音）+ 心率（外接 BLE 心率设备，可选）。
- 处理：电脑端 转写 → 说话人分离 → 声音事件 → 与心率对齐到同一时间轴 → Agent 夜间复盘。
- 输出：HTML 卡片 Feed，手机浏览器或 App 内查看。

## 文档

| 文件 | 内容 |
|---|---|
| docs/01-调研-视频与云玦.md | 视频讲了什么、云玦是什么、竞品对照、哪些是真的 |
| docs/02-可行性-手机端与音频理解.md | 安卓后台录音、保活、局域网上传、音频理解、心率来源、真机必测清单 |
| docs/03-规划-架构与里程碑.md | 启动路径、与云玦的差异、风险、待决策 |
| docs/04-架构与技术拆解.md | 架构图、九层模块清单、数据形状、接口、v0.1.x 版本序列（执行计划） |
| docs/05-机型兼容与保活.md | 各品牌后台保活路径、证据标签、引导步骤与来源 |
| docs/dev/ | 每版实现说明；[server.md](docs/dev/server.md) 是电脑端当前状态：接口、环境变量、鉴权、目录布局 |
| compat/ | 机器可读的保活引导数据 `oem-guides.json` 与 schema，手机端按它渲染引导页 |
| docs/reports/ | [隔夜执行报告](docs/reports/2026-12-30-overnight.md)：十个版本的状态、PR 合并顺序、已知缺口 |
| design/index.html | 手机端 6 屏 + 网页端 3 页的高保真预期效果，"轻小说封面 + 纸面"风格；复盘是收件箱里的一叠卡片，六种 HTML 模板，左滑右滑打反馈；右上可切换主题包。design/DESIGN.md 是设计语言与 token，design/PRODUCT.md 是产品事实，design/themes/ 是主题包（封面 + 清单） |
| docs/appendix/ | 视频转写（whisper large-v3-turbo）、三份调研子代理原始返回 |


## 怎么用

### 电脑端（家里那台 Mac）

前置：Node ≥ 22.5、ffmpeg、whisper-cli（`brew install whisper-cpp`）。首次配置 SenseVoice（默认转写引擎）：

```sh
npm --prefix server install
uv venv --python 3.14 server/.venv
uv pip install --python server/.venv/bin/python sherpa-onnx numpy
bash scripts/fetch-models.sh          # 模型下到 ~/.cache/xpin/models，不进仓库
```

生成复盘卡片要一个大模型。在仓库根目录建 `.env.local`（已 gitignore），填 OpenAI 兼容的三项：

```
LLM_BASE_URL=http://127.0.0.1:3425/v1
LLM_API_KEY=<你的密钥>
LLM_MODEL=<模型名>
```

启动：

```sh
npm --prefix server start            # http://127.0.0.1:8787，数据在 server/data/
```

- 时间轴页 `http://127.0.0.1:8787/`：拖一段音频到 `data/inbox/`，转写后按小时显示，点一句能播。
- 收件箱页 `/inbox/<日期>`：点"生成这一天的卡片"，约 1 到 2 分钟后出卡片，每张可听原音、可打反馈。
- 配对页 `/pair`：显示 6 位配对码，5 分钟有效，一次性。
- 管理页 `/admin`：每天的数据量、标星、删除、保留策略、健康事件。

要让手机连得上，服务要监听局域网：`XPIN_HOST=0.0.0.0 npm --prefix server start`，此时除配对外所有接口都要手机配对时拿到的 token。

### 手机端（安卓）

1. 装 `phone/android/app/build/outputs/apk/release/app-release.apk`（自己编译：`cd phone/android && ./gradlew assembleRelease`）。
2. 打开 App，权限页逐项允许：麦克风、通知、电池优化。
3. 设置页填电脑地址（如 `http://192.168.1.23:8787`）和配对页上的 6 位码，点"开始配对"。
4. 保活引导页：按识别出的品牌把自启动、电池不受限、后台锁定打开；识别不对就点"预览其他机型"自己选。
5. 回首页点"开始"。通知栏常驻"录音中"，每 5 分钟一段自动上传；来电自动暂停，挂断恢复。

### 日常

- 白天手机放桌上或口袋，不用管它；首页能看到已录时长、待上传段数、电量。
- 第二天早上打开 App，首页"今早的收件箱"是昨天的卡片；左滑"没用"，右滑"有用"，可撤销；可切成列表慢慢看。
- 卡片也可以在电脑收件箱页生成和反馈；连续两天把某类卡片滑成没用，第三天这类会少推。
- 电脑端删除某一天会同时清掉手机上这一天的音频；原音默认保留 30 天，转写和卡片 365 天，标星的永久保留。

## 许可证

[MIT](LICENSE)。`docs/05` 与 `compat/oem-guides.json` 里的厂商设置路径来自公开资料，按来源逐条标注。

## 一句话结论

手机端 24 小时录音已有开源先例（涛声 TaoSheng，实测约 0.5%/小时），电量不是门槛，保活和 OEM 限制才是。音频理解方面，转写、说话人分离、声音事件是成熟技术，情绪和压力推断是弱信号。本项目真正的差异点在电脑端的"时间轴对齐 + 夜间复盘 Agent + 可反馈的卡片"，这部分可以完全自建。

## 下一步

执行计划见 [架构与技术拆解](docs/04-架构与技术拆解.md)：九层模块清单、数据形状、接口、v0.1.0 起的版本序列。只做安卓。原先的六件事（手机型号、复盘生成时机、复盘用的 LLM、原音保留期、电脑唤醒策略、手机摆放）已经定了，取值见 [docs/04 第 7 节](docs/04-架构与技术拆解.md)的推荐列。
