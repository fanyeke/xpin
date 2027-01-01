# Neko Echo

**2027-01-01 · 新版设计待审阅。** 当前分支保留可复用模块，尚无完整的新版应用。旧版安装包和历史报告不代表新版进度。

Neko Echo 面向 Android 用户。黑猫和白猫共享一条聊天时间线。用户可开启全天录音，从次日来信回听原话，再引用卡片继续聊。手机管理主要数据和提醒，电脑可选。

## 审阅入口

1. [产品需求文档 PRD](docs/PRD.md) 描述第一期范围、用户操作、反例和验收目标。
2. [概要设计 HLD](docs/HLD.md) 描述系统分工、数据流、运行控制和故障恢复。
3. [研发路线图](docs/ROADMAP.md) 列出阶段依赖和首批任务。[生活日计算](docs/design/01-生活日与自然日.md)已完成模块验证。
4. [第三版交互基准](design/echo/index.html) 可下载后在浏览器打开。对照路线图 T03 验收。
5. [早期双猫原型](design/mobile/index.html) 和[页面草图](design/stage-mockups/)用于参考形象和交互。页面使用模拟素材。

## 保留资产

| 目录 | 用途 |
|---|---|
| [Android 录音模块](phone/README.md) | Kotlin 采集、播放、人声检测与相关测试，当前没有启动界面 |
| [电脑转写](server/src/asr/) | 可选转写能力，暂无新版配对服务 |
| [机型资料](compat/README.md) | 厂商设置路径、引导数据与校验依据 |
| [双猫视觉研究](design/logo-studies/) | 形象和动作源素材 |

[产品调研](docs/01-调研-视频与云玦.md)、[手机可行性](docs/02-可行性-手机端与音频理解.md)、[机型保活](docs/05-机型兼容与保活.md)保留原调查日期和限制。[旧版验证报告](docs/reports/2026-12-30-overnight.md)仅供追溯。保留模块注释中的 `docs/04` 和 `docs/dev` 分别指向[旧架构章节](https://github.com/fanyeke/xpin/blob/1c9c5044c5115b652d7cdab240dd7c0412c0be2f/docs/04-架构与技术拆解.md)和[旧实施记录](https://github.com/fanyeke/xpin/tree/1c9c5044c5115b652d7cdab240dd7c0412c0be2f/docs/dev)。

## 本地检查

使用 Node.js 22.5 以上版本、JDK 17 和 Android SDK。在仓库根目录执行。

```sh
npm ci --prefix server
node .agents/scripts/verify-docs.mjs --root .
bash scripts/ci.sh
```

真实转写测试还需 `whisper-cli`、Whisper 模型和 SenseVoice 环境。缺少时请核对测试输出的跳过数量。可用 `bash scripts/fetch-models.sh` 准备 SenseVoice 与 VAD 模型。默认查找 `server/.venv/bin/python`。本机已有模型和 uv 缓存时，用以下命令运行完整检查。

```sh
uv run --offline --no-project --with sherpa-onnx --with numpy bash -c 'export ASR_SENSEVOICE_PYTHON="$(command -v python)"; bash scripts/ci.sh'
```

`SKIP_ANDROID=1` 只适合局部检查。GitHub Actions 仅手动触发。自动化检查覆盖保留模块，整机体验按 PRD 第 8 章另行验收。

仓库代码采用 [MIT 许可](LICENSE)。第三方模型、语料和素材按各自授权使用。请勿提交录音、转写、密钥和个人备份。
