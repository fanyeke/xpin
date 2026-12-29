---
name: xpin
description: 每一屏是一张轻小说封面，纸面从底部翻上来。夜晚、沉静、有画撑着。
colors:
  paper: "oklch(0.975 0.012 85)"
  paper-raised: "oklch(0.99 0.004 85)"
  paper-sunken: "oklch(0.945 0.016 85)"
  ink-primary: "oklch(0.22 0.03 270)"
  ink-muted: "oklch(0.52 0.03 270)"
  border-subtle: "oklch(0.87 0.02 85)"
  accent-primary: "oklch(0.58 0.16 25)"
  accent-secondary: "oklch(0.60 0.08 200)"
  accent-tertiary: "oklch(0.74 0.08 60)"
  on-cover: "oklch(0.98 0.01 85)"
  cover-glow: "oklch(0.65 0.14 320 / 0.45)"
  scrim: "oklch(0.1 0.02 270 / 0.5)"
typography:
  display:
    fontFamily: "'Noto Serif SC','Songti SC','Source Serif 4',serif"
    fontSize: "2.2rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.06em"
  title:
    fontFamily: "'Noto Serif SC','Songti SC',serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.08em"
  body:
    fontFamily: "'PingFang SC','Noto Sans SC',system-ui,sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.75
  label:
    fontFamily: "'JetBrains Mono','SF Mono',ui-monospace,monospace"
    fontSize: "0.74rem"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  sheet: "28px"
  card: "20px"
  tag: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent-primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    height: "52px"
  button-glass:
    backgroundColor: "color-mix(in oklch, {colors.paper} 55%, transparent)"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.pill}"
    backdropFilter: "blur(18px) saturate(1.2)"
    border: "1px solid oklch(1 0 0 / 0.45)"
  sheet:
    backgroundColor: "{colors.paper}"
    rounded: "28px 28px 0 0"
    shadow: "0 -12px 32px oklch(0 0 0 / 0.14)"
    glow: "{colors.cover-glow}"
  card:
    backgroundColor: "{colors.paper-raised}"
    rounded: "{rounded.card}"
    padding: "16px 18px"
    shadow: "0 8px 24px oklch(0.3 0.05 262 / 0.1)"
---

# xpin · DESIGN.md

2026-12-29 第二版。第一版（黏土、暖白、琥珀）被否决，改为"轻小说封面 + 纸面"，方向编号 A3。

## Overview

视觉北极星：一册轻小说的封面。整屏是一张画，奶白的纸从底部翻上来，字压在画上。晚上读复盘时它是沉静的，白天瞄首页时它是干净的。

层级从下到上：封面画 → 氛围光 → 纸面 → 玻璃控件。只有这四层，不再多。

刻意不做的：细直角框堆叠、小图、盒子排得像后台面板；厚底伪 3D 按钮；蓝紫黄的老套配色；情绪高涨的亮色。

## 主题包

主题是插件，不是散落的色值。一个主题一个文件夹，清单里写清封面、纸色、墨色、强调色和氛围光。网页端和手机端读同一份清单，新主题放进文件夹即生效。

```
design/themes/
  themes.json        索引：schemaVersion、default、themes[]
  <id>/theme.json    单个主题清单，字段同索引里的一项
  <id>/cover.webp    9:16 竖幅封面，长边 1400
  mascot.webp        伴侣角色，所有主题共用
```

清单字段：`id`、`name`、`cover`、`motion`、`paper`、`paper2`、`ink`、`muted`、`line`、`accent`、`accent2`、`accent3`、`onCover`、`glow`。颜色一律 OKLCH。`accent` 只给一个主操作；`accent2` 给"模式"，`accent3` 给"建议"；`glow` 是纸面顶部那圈氛围光，取自封面主色。

内置三套：星夜列车（默认，绯红强调）、深海车站（青色）、雪夜车站（石板蓝）。

## Colors

- 纸面是奶白或带一点主题色相的近白，不用纯白；墨色是深靛或深青，不用纯黑。
- 强调色只有一个饱和点，面积不超过屏幕的 5%。`accent` 的选取避开蓝紫黄组合，优先从封面里取一个不抢戏的暖色或深色。
- 画上的文字用 `on-cover` 近白，加一层 `scrim` 遮罩保证对比；纸上的文字用 `ink`，正文对比度 ≥ 4.5:1。
- 三块内容的区分靠小标题和顺序，不靠大面积色块。需要标记时用 2px 小圆点，不用彩色胶囊。

## Typography

- 标题用衬线 Noto Serif SC / Songti SC，只用在日期、页面标题、卡片标题。正文用 PingFang SC，数字与时间用等宽 `tabular-nums`。
- 标签不做字距拉宽；用字号和颜色区分，不用大写。
- 中文正文行高 1.75，阅读列宽 28 到 36 个汉字。
- 画上的日期用 Display 2.2rem，纸上的标题用 Title 1.5rem。

## Layout

- 手机：封面满幅。首页的纸从 470px 起，复盘从 420px 起，设置类从 130 到 150px 起。画上只放一个标题和一句话，标题贴顶部天空，不压角色。
- 桌面：时间轴和管理页用 190px 封面横幅，标题压在横幅底部；复盘页左侧 340px 整张封面，右侧三栏卡片。
- 底部操作栏：两个按钮，一主一次，主按钮实色，次按钮玻璃。

## Elevation & Depth

- 纸面向上投影 `0 -12px 32px oklch(0 0 0 / 0.14)`，顶部一圈氛围光。
- 卡片只用柔和投影，不描边；分隔用 1px `border-subtle`。
- 玻璃控件：纸色 55% 透明加 18px 背景模糊，内侧一道高光，外一道半透明白边。

## Shapes

- 纸面圆角 28，卡片 20，标签 16，按钮和分段控件 pill。同心规则：外圆角 = 内圆角 + 内边距。
- 图标线性 1.7 到 2px，不用实心色块。

## 收件箱与卡片

复盘的最终形态是一叠卡片，不是一页长文。每天一早送到收件箱；手机上有两种看法，电脑上一种。

- 卡片堆叠（手机默认）：顶层卡片完整，后面两张露出边并略微旋转、压暗。左滑"没用"，右滑"有用"，拖拽跟手，松手回弹或飞出，飞出后可撤销。
- 信息流（手机）：同一批卡片纵向排，已反馈的标灰。
- 三栏瀑布（电脑）：封面横幅取天空那一段，卡片完整渲染，可按"全部 / 已反馈"筛。

卡片是 Agent 产出的 HTML：Agent 选一种模板、写一段正文；外壳固定，左上角模板标记（颜色随模板：事件绯红、模式青、问题与建议杏），右上角时间，底部"听原音"和三个反馈。HTML 只允许白名单标签与内联样式，无脚本、无外链，不超过 16 KB；校验失败时用标题加纯文本降级。

六种模板：

| 模板 | 正文 | 用在 |
|---|---|---|
| day 今天的一天 | 纵向小时间轴，4 到 6 个时刻，每个一句 | 收件箱第一张 |
| event 发生了什么 | 标题、原话引用块、一句上下文 | 有出处的事件 |
| pattern 值得注意的模式 | 标题、7 天小柱图、"为什么现在提" | 跨日重复 |
| question 给你的问题 | 大字问句、一句说明、三个回复胶囊 | 不给结论的时候 |
| suggestion 建议 | 标题、一句说明、一个动作按钮 | 可以立刻做的事 |
| quote 今天的一句话 | 大字引用、一句场景 | 值得留住的原话 |

动效：卡片入场用弹簧，依次错开 80 毫秒；滑动跟手，飞出 0.5 秒弹簧；撤销从边上弹回。反馈后按钮变灰并写"已记下"。

## Components

- 车票标签（首页状态）：纸色卡片，左侧虚线打孔和一个强调色圆点，状态词衬线，下面一行等宽数字。暂停时圆点换警告色，状态词写"已暂停"。
- 纸面（sheet）：圆角 28，内边距 20，从底部弹性滑入。
- 玻璃按钮：高 52，pill，`backdrop-filter`。
- 卡片：白纸，圆角 20，标题衬线，正文 0.9rem，证据条 pill 底色 `paper2`，反馈是下划线文字链接。
- 封面横幅（桌面）：190px，底部渐变到纸色，标题压底部。
- 分栏封面（桌面复盘）：左侧整张，右侧渐变到纸色。

## Do's and Don'ts

- 要让画撑住整屏，图不小于屏幕宽度的 100%；不要把图缩成缩略图排在卡片里。
- 标题放天空上，不放角色脸上；画上的字必须加遮罩。
- 按钮要平：实色或玻璃，不做厚底、不做硬投影、不做伪 3D。
- 夜里要沉静：亮度可以低，饱和度不要高，不要粉彩大面积铺。
- 不要蓝紫黄三色同屏；强调色一个就够。
- 不要细直角框堆叠；分层靠纸面、投影和留白。
- 标签不要拉字距；中文不吃这一套。
