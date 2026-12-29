# 项目决策与提案

只记录代码和测试表达不了的决定。写清当时的约束、比较过的方案和取舍。正文用中文，供校验的文件头保留英文。

## 在哪里记录

在本目录下按 `{lifecycle}/{class}/YYYY-MM-DD-kebab-topic.md` 保存。`lifecycle` 表示进展，`class` 表示主题。

- `proposed/` 存放提案，写清问题、方案、备选方案和验收标准。必要时补充风险。
- `implemented/` 存放已经执行的决定。第 3 行改为 `Status: implemented`，按 `## 问题背景`、`## 最终决策`、`## 备选方案`、`## 影响与后果` 描述现状，删去提案、计划和验收标题。路径或默认值变化时同步更新。
- `rejected/` 只保留有助于避免重复错误的提案。第 3 行写 `Status: rejected — <一句话理由>`，其余内容保留原文。
- `archived/` 存放历史记录。保留 `Status: implemented`，在第 4 行加 `Archived: YYYY-MM-DD`。归档后只读，查当前行为时请看现行文档。

主题限 `feature`、`bug-fix`、`simplification`、`architecture`、`process`、`testing` 六类。按目录或关键词查找，不另建总索引。小幅界面调整或纯文件搬移通常无需单独记录。

## 提案例子

以下示例可保存到 `proposed/feature/2026-12-27-order-export.md`。替换日期和业务内容后，在项目根目录运行 `node .agents/scripts/verify-docs.mjs`。

```markdown
# Agent Note: 按筛选结果导出订单

Status: proposed

## 问题背景
用户筛选已付款订单后，导出文件里仍有已取消订单。

## 提案方案
导出当前筛选条件下所有匹配的订单，覆盖全部分页。

## 备选方案
只导出当前页更快，但会漏掉下一页符合条件的订单。

## 验收标准
已付款的 A、B 分别位于两页，C 已取消。筛选已付款后，导出应包含 A、B，且不含 C。
```
