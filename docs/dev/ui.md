# 手机端界面：组件库、token 与动效

写于 2026-12-30，issue #29 Phase A（组件库、首页、收件箱卡片堆叠、配对页）。
设计稿是 `design/index.html`（9 屏），token 源头是 `design/themes/<id>/theme.json`，形状与动效规则写在
[design/DESIGN.md](../../design/DESIGN.md)。手机端不引入第三方 UI 套件，组件都在 `phone/src/ui/`。

## 1. 四层结构

每一屏从下到上只有四层，`Screen` 把它们摆好，别的组件不再自己叠层：

1. **封面画**：`{server}/themes/<id>/cover.webp`；没配对或取不到时用打包在 app 里的
   `phone/src/assets/covers/hoshizora.webp`，所以第一屏永远有画。
2. **星点**：`Stars`，七颗白点按设计稿的百分比位置撒在画上，3.4 秒呼吸一次。
3. **渐隐 / 遮罩**：`Screen` 的 `fade` 三选一，对应设计稿 `.cover` / `.cover.top` / `.cover.dim`
   三条渐隐配方，用 SVG 线性渐变画。
4. **纸面与玻璃控件**：`Sheet`（圆角 28、从底部弹入、顶部一圈氛围光）+ 玻璃按钮 / 分段控件。

首页与配对页有纸面（`sheetTop`），收件箱没有纸面（不给 `sheetTop`，卡片就是纸）。
安全区在 `Screen` 里收口，业务屏不再自己算 inset。

## 2. 组件清单（`phone/src/ui/`）

| 文件 | 职责 | 关键点 |
| --- | --- | --- |
| `Screen.tsx` | 四层结构、安全区、底部操作条、返回按钮 | `fade`、`sheetTop`、`header`、`bottomBar`、`coverUri` |
| `Sheet.tsx` | 纸面，可选抓拽改高度 | `top`、`snapTops`、`onSnap`；不发 `snapTops` 就没有抓手 |
| `Stars.tsx` | 星点 | 减少动效时只留静态点 |
| `Ticket.tsx` | 首页状态车票 | `tone`: `recording`（强调色）/ `paused`（警告色）/ `idle` / `stopped` |
| `GlassButton.tsx` | 主按钮与玻璃按钮 | `variant`：`primary` 实色、`glass` 纸色 55% 加白边与内侧高光；按下 180 ms 缩到 .97 |
| `SegmentedControl.tsx` | 两三项切换 | 滑块是一个 shared value，量到宽度后才出现 |
| `Chip.tsx` | 胶囊按钮 / 标签 | 描边不铺色；`selected` 用强调色 |
| `Metrics.tsx` | 三列指标条 | 衬线数字 + 等宽小字，列间发丝竖线 |
| `text.tsx` | `Serif` / `Sans` / `Mono` | 三档字族与字号阶梯都在这一个文件里 |
| `Icon.tsx` | 线性图标 | lucide 单图标入口，默认 1.8 描边、颜色跟主题 |
| `Divider.tsx` | 1px 分隔线 | 只用在并排两块的接缝 |
| `CardShell.tsx` | 卡片外壳（从 `inbox/` 迁来） | 模板标记、时间、正文 WebView、页脚「听原音」与三个反馈 |
| `Deck.tsx` | 卡片堆叠 | gesture-handler 跟手、reanimated 弹簧、飞出、后两张露边压暗 |
| `UndoBar.tsx` | 飞出后的撤销条 | 玻璃 pill，「已记下 · 撤销」 |
| `deckDrag.ts` | 堆叠松手判定 | 纯逻辑，jest 直接驱动 |
| `theme.tsx` | 主题上下文 | `ThemeProvider` / `useTheme` / `tokensFor` / `coverSource` |
| `motion.ts` | 动效参数表 | 曲线、弹簧、时长、减少动效分支 |
| `tokens.ts` | **生成文件** | 由 `phone/scripts/gen-theme.mjs` 产出，不要手改 |

用法示例：

```tsx
import {ThemeProvider, tokensFor} from '../ui/theme';
import {Screen} from '../ui/Screen';
import {GlassButton} from '../ui/GlassButton';

<ThemeProvider theme={tokensFor(theme)}>
  <Screen fade="home" coverUri={coverUri} sheetTop={430} bottomBar={<GlassButton label="暂停" variant="primary" />}>
    {/* 纸面里的内容 */}
  </Screen>
</ThemeProvider>
```

组件内部一律 `useTheme()` 取色，不接颜色 props；想换主题就换 `ThemeProvider` 的 `theme`。
卡片式的 `CardShell` / `Deck` 还保留 `theme` 入参（给 WebView 拼 CSS 变量用），它们会自己包一层
`ThemeProvider`，所以单独渲染也拿得到颜色。

## 3. token 怎么生成

`design/themes/` 是唯一的颜色源头，手机端的 `phone/src/ui/tokens.ts` 是产物：

```sh
node phone/scripts/gen-theme.mjs          # 重写 tokens.ts
node phone/scripts/gen-theme.mjs --check  # 只比对，不一致退出码 1
```

- 换算用的是与 `phone/src/inbox/oklch.ts` 同一套 OKLab 数学（脚本里有一份镜像实现，
  `__tests__/ui/tokens-motion.test.ts` 会把两边算出来的颜色逐个比对，也在跑 `--check` 防止产物漂移）。
- 卡片纸 `card` = 纸色混 55% 白，和 WebView 侧的 `--card` 同源。
- 与主题无关的 token（星点、遮罩、玻璃边、成功色、警告色）也在 `tokens.ts` 的 `shared` 里，
  阴影配方在 `shadows` 里（`shadowColor/shadowOffset/shadowOpacity/shadowRadius/elevation`）。
- 内置三套：`hoshizora`（默认）、`shinkai`、`yukiyo`。

## 4. 动效规则

`phone/src/ui/motion.ts` 是唯一参数表：

| 场景 | 机制 | 参数 |
| --- | --- | --- |
| 控件状态（按下、分段切换、反馈变灰） | `withTiming` | 180 ms，`Easing.bezier(0.22, 1, 0.36, 1)` |
| 有体重的东西入场（纸面翻上来、车票弹出、撤销条） | `withSpring` | 阻尼 18、刚度 180、质量 1（观感约 0.5 s） |
| 卡片依次入场 | `staggerDelay(i)` | 每张错开 80 ms |
| 拖拽松手回弹 | `withSpring` | 阻尼 20、刚度 220（比入场紧，立刻收回） |
| 卡片飞出 | `withTiming` | 500 ms，指数缓出，飞出后 `opacity → 0` |
| 系统要求减少动效 | 只留透明度 | 160 ms（区间 120–180 ms），不位移、不缩放、不循环 |

写法约束：

- 逐帧动画只写 shared value 和 `useAnimatedStyle`，不在 `requestAnimationFrame` 里 `setState`。
- 手势分两段：TRACK 段 1:1 跟手（shared value，零延迟）；RELEASE 段交给弹簧或飞出，随时可打断。
- 减少动效的判断统一走 `useReducedMotionPref()`（包了 reanimated 的 `useReducedMotion`），
  组件里不要再自己读系统设置。

## 5. 加一套新主题

1. 在 `design/themes/<id>/` 放 `theme.json`（字段 `id`、`name`、`cover`、`motion`、`paper`、`paper2`、
   `ink`、`muted`、`line`、`accent`、`accent2`、`accent3`、`onCover`、`glow`，颜色一律 OKLCH）和
   `cover.webp`（9:16 竖幅）。把这一项加进 `design/themes/themes.json`。
2. 跑 `node phone/scripts/gen-theme.mjs`，提交更新后的 `phone/src/ui/tokens.ts`。
3. 只装服务端主题包、不改手机：不用生成也能用 —— 手机拿到未知 id 时 `tokensFor()` 会按同一套 OKLCH
   数学从清单现算一份 token；封面走 `{server}/themes/<id>/cover.webp`。
   生成 `tokens.ts` 的意义在于内置三套的颜色有测试兜底、离线时不需要网络。
4. 内置的封面目前只有星夜列车一张；新主题的封面要在手机已经配对、能取到服务端封面时才有画。

## 6. 字体

- 标题：Noto Serif SC（OFL），装在 `phone/src/assets/fonts/NotoSerifSC.ttf`，许可证同目录 `OFL.txt`。
  这一份是从可变字体的 `wght=600` 抽出来的静态字面（14.2 MB，覆盖完整字符集）。
- `phone/react-native.config.js` 声明 `assets: ['./src/assets/fonts']`，`npx react-native-asset`
  把它链接到 `phone/android/app/src/main/assets/fonts/`（安卓构建不跑 asset 命令，链接结果要一起提交）。
- 用的时候 `fontFamily: 'NotoSerifSC'` 且**不要**再加 `fontWeight`：安卓的字体管理器会为粗体去找
  `NotoSerifSC_bold.ttf`，找不到就掉回系统无衬线（`text.tsx` 已经固定 `fontWeight: 'normal'`）。
- 正文走系统 `sans-serif`（中文落到系统 Noto Sans CJK），数字与标签走 `monospace` + `tabular-nums`。

## 7. 验证

```sh
cd phone && npx jest --ci        # 组件结构测试在 __tests__/ui/，业务屏测试在 __tests__/r/...
cd phone/android && ./gradlew assembleDebug
bash scripts/ci.sh
```

模拟器（`xpin-api36`）里的截图与设计稿并排对比见 issue #29 的报告；`design/` 只读，
设计稿截图用 `node ~/.config/alma/skills/ui-craft/scripts/shoot.mjs` 对着本地 http.server 拍。

## 8. Phase B：余下页面与布局规则

写于 2026-12-30，issue #29 Phase B（修模拟器暴露的问题 + 信息流、保活引导、设置、权限四屏，
三主题各截一轮）。组件库没加新概念，下列规则是从实测的四个 bug 里落下来的写法约定。

### 8.1 屏幕级布局（`Screen` / `Sheet`）

- **没有纸面的屏，内容层必须四边贴满**：`screen-overlay` 是 `absoluteFill` + `pointerEvents="box-none"`。
  只写 `bottom` 不给 `top` 时高度是内容高度，里面 `flex: 1` 的 `Deck` 拿到 0 高，`absolute + top/bottom`
  的卡片会被算成负高，整叠塌成几条边（Phase B 的 P0）。`box-none` 是为了别吃掉画上标题和分段控件的触摸。
- **纸面里的滚动区要 `flex: 1`**（`screen-scroll`）：纸面是 `absolute + top/bottom`，高度定死，
  滚动区不抢剩余高度就会按内容长出去，后面的行被裁掉且滚不动。
- **底部固定条要在滚动内容里留出来**：内容区 `paddingBottom = insets.bottom + 控件高 + 间距`，
  直接用 `CONTROL_ROW_HEIGHT` 这类常量算，别写死 116 这种数（改按钮高度会再压回去）。
- **画上只有一个标题和一张车票**；指标条、设备状态（已上传 / 电量）都在纸面里。
  顺序按设计稿 #p1：标题 → 扇形预览 → 指标条 → 按钮（`InboxEntry` 的 `metrics` 槽就是给这个顺序留的）。

### 8.2 行向容器里的 flex

- **行向容器里的正文不能用 `flex: 1`**：flex-grow 子节点会把整行顶成可用宽度，父级再写
  `alignSelf: / alignItems: 'flex-start'` 也收不回来。车票卡就是这么被拉满整行的，改成
  `flexShrink: 1` 之后按内容收窄到 223×63（设计稿 215×64）。要“随内容宽度”的块（车票、Chip）照此办理。
- 需要撑满的才用 `flex: 1`，并确认父级有一条定值的高度（`CardShell.fill`、`Deck` 的顶层卡）。

### 8.3 工作线程

- **别把 `ref.current` 传进 worklet**：reanimated 会序列化 worklet 捕获的对象，之后每次渲染改它的
  `.current` 都会刷一条 `[Worklets] Tried to modify key current`，开发包上还弹 LogBox 提示条盖住界面。
  工作线程要读的量走 `useSharedValue`（`Deck` 的 `widthSV` / `reducedSV`），JS 线程自己用的回调
  放在不会被 worklet 捕获的 ref 里，落地回调写成定值的 `useCallback`。
- 手势照旧：TRACK 段 1:1 跟手，RELEASE 段交给弹簧 / 飞出，随时可打断。

### 8.4 颜色与控件

- **画上的字用 `onCover` / `shared.coverText`，纸上的字用 `ink` / `muted`**，不能混。收件箱滑动区的
  提示字原来是画上的近白色，落在纸面上等于看不见，改成 `muted`。
- **分组用留白 + 一档色阶（`paper2` 块），不叠描边框卡片**（设置、权限、保活引导三屏都按这个来）；
  行之间用 1px `line` 发丝分隔，需要边缘的只有输入框。
- 开关统一用主题色 `Switch`（`trackColor` 用 `line` / `accent`，`thumbColor` 用 `card`），
  品牌选择器与主题选择器都用 `Chip`，不再各写一套 pill。
- 保活引导页按设计稿 #p6：步骤是一组行——序号 / 勾选圆片 + 衬线步骤名 + 等宽路径 + 玻璃
  「去设置」与「标记已做」；品牌选择器是 Chip 组。
- 配对页的二维码是占位（真码在电脑屏幕上），用 21×21 的固定模块网格（三个定位点 + 时序行 +
  固定种子的数据区），每次渲染一模一样。

### 8.5 主题

- `RecorderApp` 用 `ThemeProvider` 把当前主题包发给所有屏，并把 `coverUri` 交给设置、权限、
  保活引导三屏，换主题时封面与纸色一起换（之前这三屏固定读 `recorder/theme` 的星夜列车色值）。
- `recorder/theme.ts` 只剩老测试与旧组件在用，新代码一律 `useTheme()`。
