# 主题包与动效（server v0.1.7）

v0.1.7 把网页端从现在的一页一色改成「读同一份主题包清单，切一次主题三页都变」。设计事实来源是 [`design/DESIGN.md`](../../design/DESIGN.md) 与 [`design/themes/themes.json`](../../design/themes/themes.json)；本文件记录服务端怎么读它、页面外壳怎么用、动效按什么规则落地。接口与环境变量总表见 [server.md](server.md)。

## 清单读取（`server/src/web/theme.ts`）

```
design/themes/
  themes.json        索引：schemaVersion、default、themes[]
  <id>/theme.json    单个主题清单，字段同索引里的一项（cover 相对本目录）
  <id>/cover.webp    9:16 竖幅封面
```

- 启动时读一次，不是每次请求读：`startServer` 里 `readThemeManifest(designDir)`，`designDir` 取 `deps.designDir`（测试注入）→ `XPIN_DESIGN_DIR` → `<repo>/design`。
- **索引和包两份都读，字段逐个比对**。索引里一项与 `<id>/theme.json` 必须一致（`id`、`name`、封面解析后的路径、十个色值）；任一处缺失或不一致都抛 `ThemeManifestError`，报错信息带文件名、主题 id 和字段名，例如 `shinkai/theme.json: missing field "accent3"`、`themes.json theme "yukiyo": field "glow" must be an oklch colour`。两份漂移正是「网页和手机同一主题不同颜色」的成因，所以这里判错而不是挑一个赢。
- 校验规则：`id` 匹配 `[a-z0-9-]+`；`name` 非空；`cover` 是 `design/themes` 下的相对路径（不含 `..`）；十个色值必须是 `oklch(...)` 形态（DESIGN.md：颜色一律 OKLCH）。这条同时挡住把 CSS 片段塞进色值。
- 索引 `default` 不在 `themes` 里、`themes` 为空、两个包用同一个 `id`，都是错。
- 服务边界上失败不放行，但也不让页面变成无主题：`loadThemes(designDir, onProblem)`（严格版 + 回落）在启动时被调用，读不通就记 `themes.manifest_failed`（带原因）并回落到内置的 `FALLBACK_MANIFEST`（星夜列车一份）。
- `theme.json` 里的 `motion` 字段本版不消费（留给手机端动效），网页的动效步调写死在 `shell.ts`。

## 当前主题的优先级

`selectTheme(manifest, { cookie, query })`：**cookie `xpin_theme` > 查询参数 `?theme=` > 清单 `default`**。

- 只有清单里存在的 id 才算数。cookie 里是一个已经不存在的包（比如删掉的 pack）时，它不是「选中了一个未知主题」，而是这条来源无效，继续看 `?theme=`，都没有才回到 `default`。这样换过主题之后留着的旧 cookie 不会把显式的 `?theme=` 挡住。
- 未知 id 一律回落 `default`（`pickTheme` 的老行为不变）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/v1/themes` | 清单 JSON（`{schemaVersion, default, themes[]}`，与 `themes.json` 同形）。手机端不读这个接口，直接读 `/themes/themes.json` 原文件（[inbox-app.md](inbox-app.md)） |
| POST | `/v1/theme` | 体 `{id}`：写 cookie `xpin_theme=<id>; Path=/; Max-Age=31536000; SameSite=Lax`，返回 `{theme}`；未知 id 回落 default 并把 default 写进 cookie；体坏了 400 `invalid_body`，没有 id 400 `invalid_theme` |
| GET | `/theme/<id>?next=<path>` | 切换器用的纯链接：写 cookie 后 303 回到 `next`。`next` 只接受本机路径（`^/(?!/)[^\s\\]*$`），`//host`、带 scheme、带 `\`、带空白或任何控制字符（`\t`、`\n`、`\r`、`\0`、`\x7f`）一律回 `/`——浏览器会把路径里的控制字符删掉，`/<tab>/evil.example` 就成了 `//evil.example` |
| GET | `/themes/<path>` | `design/themes/` 下的静态资源：图片 `cache-control: public, max-age=3600`，清单 `public, max-age=60, must-revalidate`；带 `..` 或绝对路径 404 |

页面上的三个圆点指向 `/theme/<id>?next=<当前路径+查询>`，所以切换不需要 JS，也不会丢掉 `?filter=feedback`。

## 页面外壳（`server/src/web/shell.ts`）

`renderPage({ title, theme, themes, body, activeNav, ... })` 是四个页面共用的外壳；页面自己给 `body`、`styles`、`script`：

- `<style>` 里的顺序固定为：**主题变量 → 外壳规则 → 页面规则 → 动效规则**。动效放最后，页面里已有的 `.line:hover` 这类规则不会因为优先级打平而吃掉按下缩放。
- 顶部 190px 横幅（DESIGN.md 桌面尺寸）：`<img class="cover" src="/themes/<cover>">`，`object-fit: cover` + `object-position: 50% 0` 取封面天空那一段；底部渐变到纸色，标题压在底部；横幅下沿一圈 `--glow` 氛围光。
- 横幅右上：页面导航（`activeNav` 高亮，`aria-current="page"`）与主题切换器（每个包一个圆点 + 名字，圆点用该包的 `accent`，当前包加 accent 描边与 `aria-current="true"`）。
- 导航项默认是「时间轴 `/`」+「收件箱 `/inbox/<day>`」（只有当前有日期时才画收件箱）；页面集合变化时用 `nav` 覆盖整条。
- `body` 放进 `<main>`，`script` 放在 `</main>` 之后。

### 变量映射

theme.json 的字段按 `design/index.html` 的名字落成 CSS 变量：

| theme.json | CSS 变量 |
| --- | --- |
| `paper` | `--paper` |
| `paper2` | `--paper2` |
| `ink` | `--ink` |
| `muted` | `--muted` |
| `line` | `--line` |
| `accent` | `--accent` |
| `accent2` | `--accent2` |
| `accent3` | `--accent3` |
| `onCover` | `--onCover`（同时给一份 `--on-cover` 别名） |
| `glow` | `--glow` |

`--on-cover` 与 `design/index.html` 里的 `--onCover` 写法不同，两个名字都发一份，谁的引用都能取到值。

### 页面怎么接

```ts
renderPage({
  title: '时间轴',
  documentTitle: '时间轴 · 2026-12-29',
  subtitle: '2026-12-29 · 已录 2 分 · 3 句 · 缺口 0 秒',
  theme,              // selectTheme(manifest, …) 选出来的当前包
  themes,             // manifest.themes，切换器每个包一个圆点
  activeNav: 'timeline',
  inboxHref: '/inbox/2026-12-29',
  selfPath: '/?day=2026-12-29',
  styles: STYLES,
  body: '…',
  script: SCRIPT,
});
```

v0.1.6 这条基线上只有时间轴页和收件箱页，两页都已经走外壳。`/admin`、`/pair`（以及 `/admin/asr`）在 v0.1.3 那条基线上，还没合进这条基线，所以本版没有它们：合过去时给这两个页面各加一次 `renderPage(...)` 调用，`activeNav` 传 `'admin'` / `'pair'`，导航用 `nav` 覆盖成四项（时间轴、收件箱、管理、配对）即可，表格与按钮逻辑不动。

## 动效规则（按 DESIGN.md「收件箱与卡片」+ `design/index.html` 的曲线值）

| 规则 | 实现 |
| --- | --- |
| 曲线 | `--ease: cubic-bezier(.22,1,.36,1)`、`--spring: cubic-bezier(.34,1.3,.64,1)`，与设计稿同值 |
| 卡片入场 | `.card, .line { animation: pop .6s var(--spring) both }`，`pop` 从 `scale(.92)` 到原尺寸 |
| 依次错开 | `.card:nth-of-type(n), .line:nth-of-type(n) { animation-delay: (n-1) × 80ms }`，写到第 12 张 |
| 页面切换淡入 | `body { animation: fade-in .24s var(--ease) both }` |
| 按钮按下 | `button, .pill, .theme, [data-feedback] { transition: transform .18s var(--ease) }`，`:active` 时 `scale(.97)` |
| 环境动效 | 横幅星点 `.stars { animation: tw 3.4s ease-in-out infinite }`，`opacity` 在 .45 与 .95 之间 |
| 反馈后变灰 | 收件箱点反馈成功把三个链接换成灰字「已记下」（v0.1.6 已有行为，本版保留） |
| 减少动效 | `@media (prefers-reduced-motion:reduce)` 把上述动画与过渡整段关掉（`animation:none` / `transition:none` / 按下 `transform:none`），不是把时长压到 0.01ms，也没有 `!important` |

只动 `transform` 与 `opacity`，不碰布局属性；`prefers-reduced-motion` 段是整张样式表的最后一段，页面规则盖不住它。

## 测试

```bash
cd server
npx vitest run test/theme.test.ts test/page-shell.test.ts test/page-motion.test.ts \
  test/inbox-page.test.ts test/timeline-page.test.ts test/theme-api.test.ts
```

- `test/theme.test.ts`：清单读取（三包齐全、索引与包缺字段、缺 `theme.json`、两份不一致、非 OKLCH 色值、`default` 不存在、重复 id、空清单）、宽松回落、cookie > 查询 > default、cookie 头解析与 cookie 串格式。
- `test/page-shell.test.ts`：变量映射、横幅封面与取景、标题/副标题/文档标题、切换器三项与高亮、导航与 `nav` 覆盖、`main` 与脚本位置、转义。
- `test/page-motion.test.ts`：两条曲线、弹簧入场、80 ms 错开、240 ms 淡入、180 ms 按下、星点闪烁、页面规则在动效规则之前、`prefers-reduced-motion` 段（且不含 `0.01ms` 与 `!important`）。
- `test/theme-api.test.ts`：`/v1/themes`、`POST /v1/theme` 与回落、坏请求体、`/theme/<id>?next=` 的跳转与安全校验、两个页面的 cookie/查询/default 优先级、`/themes/` 的缓存头与越界 404、`XPIN_DESIGN_DIR`。
- `test/inbox-page.test.ts` / `test/timeline-page.test.ts`：两页都经过外壳（标题、变量、横幅、切换器、导航高亮）且原有内容逻辑不变。

## 已知缺口

- `/admin`、`/pair` 不在 v0.1.6 这条基线上（见上「页面怎么接」），所以本版的主题外壳只覆盖时间轴页与收件箱页；`/admin` 的表格与保留逻辑由 v0.1.8 负责，合到那条线上时按上面三行接一次 `renderPage`。
- 手机端的主题切换与手机端动效由 v0.1.5 负责；本版只提供 `GET /v1/themes` 与同一份清单。手机实际读的是 `/themes/themes.json` 原文件。
- 手机端若要「跟着网页端走」，需要读 `xpin_theme` cookie 或自己存本地偏好；本版没有做跨端同步（没有账号体系）。
- `?theme=` 只在没有 cookie 时生效（优先级如此）；想换主题请用切换器或 `/theme/<id>`，它们会写 cookie。
- 主题包的 `motion` 字段没被网页消费；`--star`、`--scrim`、`--shadow-card` 等非主题色仍是设计稿常量，不随包变化。
