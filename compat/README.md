# compat —— 机型兼容与保活引导数据

这个目录放机器可读的 OEM 保活引导数据 `oem-guides.json`（schema 见 `oem-guides.schema.json`，两者都来自分支 `docs/oem-compat`，PR [#16](https://github.com/fanyeke/xpin/pull/16)；#16 合并前本分支只先放了这份说明和手机侧的拷贝）。

## 谁读这份数据

| 消费方 | 路径 | 用途 |
| --- | --- | --- |
| React Native | `phone/src/assets/oem-guides.json` | 引导页渲染 `steps` |
| Android / Kotlin | `phone/android/app/src/main/assets/oem-guides.json` | `BrandResolver` 按别名选品牌 |

`oem-guides.json` 在仓库根是单一来源，手机侧两处是拷贝。

## 怎么同步

```sh
node phone/scripts/sync-compat.mjs          # 从 compat/oem-guides.json 写两份拷贝
node phone/scripts/sync-compat.mjs --check  # 只校验，不写；不一致就退出 1
```

`compat/oem-guides.json` 不在当前分支时，脚本只校验两份拷贝互相一致并打印提示。

## 改数据的顺序

1. 在仓库根改 `compat/oem-guides.json`（或在 `docs/oem-compat` 分支改，合并后同步）；
2. 跑 `node phone/scripts/sync-compat.mjs`；
3. 跑 `cd phone && npx jest --ci`——`__tests__/keepalive/compat-sync.test.ts` 会挡住两份拷贝漂移，`BrandResolverTest` 会挡住别名表与解析器脱节。

不要直接改手机侧的两份拷贝。
