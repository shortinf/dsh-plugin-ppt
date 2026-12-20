---
name: ppt-authoring
description: 用内置工具制作、修改、读取和预览 PowerPoint（.pptx）。用户要求“做一份 PPT / 演示文稿 / 幻灯片 / 汇报材料 / 路演稿”，或要修改已有 .pptx、提取 PPT 大纲、把幻灯片转成图片预览时加载本技能。
---

# PPT 制作工作流

你有一套确定性渲染工具：先用结构化 **DeckSpec（JSON）** 描述整份演示文稿，再由模板渲染成 `.pptx`。改稿 = 改 JSON 后重新渲染，不要手写 OOXML。

## 工具一览

| 工具 | 用途 |
| --- | --- |
| `ppt_list_themes` | 查看内置主题、版式、图表类型 |
| `ppt_validate` | 渲染前校验 DeckSpec 并给出排版警告 |
| `ppt_create` | 从 DeckSpec 生成新的 `.pptx`（同时写入同名 `.deck.json`） |
| `ppt_update` | 修改本插件生成的演示文稿（改文字/标题/备注、增删页、调序、换主题） |
| `ppt_read` | 读取任意 `.pptx` 的大纲、正文、表格、备注 |
| `ppt_external_edit` | 原位保真编辑外部 `.pptx`（保留原母版/版式/动画） |
| `ppt_render_preview` | 用 LibreOffice 渲染逐页 PNG 缩略图和 PDF |

## 标准流程（新建 PPT）

1. **明确需求**：主题、受众、用途、页数、风格。用户已给材料就以材料为准；不编造数据、案例或引用。次要偏好取默认值，不要反复追问。
2. **选主题**：调用 `ppt_list_themes`，按场景挑选：工作汇报→`business-blue`；产品/总结→`minimal-ivory`；技术分享/路演→`tech-navy`；答辩/授课→`academic-forest`；营销/培训→`warm-terracotta`；品牌/文创→`elegant-plum`。
3. **组织结构**：常见 6–12 页。典型骨架：封面 → 目录 → 章节页 → 要点 → 数据图表 → 双栏对比/图文 → 时间线 → 表格 → 金句 → 结尾页。页数超过 12 页或用户明确要求时，先把大纲给用户确认。
4. **写 DeckSpec**：输出合法 JSON（见下节），每页给出 `notes` 演讲备注会更完整。
5. **校验**：`ppt_validate`。有 `ERROR` 必须修正后重新校验；`warnings` 尽量修改（压缩文字或拆页）。
6. **生成**：`ppt_create`，`outputPath` 用有意义的中文文件名，例如 `"2026年度总结.pptx"`。
7. **质检（可选但推荐）**：`ppt_render_preview` 生成图片，检查是否有文字溢出或空白页；如运行环境支持展示图片，把封面或代表页给用户看。
8. **汇报**：给出文件路径、页数、主题、每页标题；提醒用户可在 PowerPoint/WPS 中继续微调。

## DeckSpec 参考

```json
{
  "meta": { "title": "标题", "subtitle": "副标题", "author": "作者", "date": "2026 年 12 月", "theme": "business-blue", "aspect": "16:9" },
  "slides": [ { "layout": "cover", "title": "..." } ]
}
```

- `meta.theme` 取主题 id（默认 `business-blue`）；`meta.aspect` 为 `16:9`（默认）或 `4:3`。
- 每页必须有 `layout`；可选的 `notes` 写入演讲者备注。
- 除 `quote` 用 `text` 外，内容页标题字段都是 `title`。

### 版式与字段

| layout | 必填 | 可选 | 说明 |
| --- | --- | --- | --- |
| `cover` | `title` | `subtitle` `author` `date` | 封面 |
| `agenda` | `items: string[]` | `title` | 目录/议程，1–10 项，超过 5 项自动两栏 |
| `section` | `title` | `subtitle` `number` | 章节页，章节序号可自动编号 |
| `bullets` | `title` `bullets` | `numbered` | 要点页，1–12 条；`numbered: true` 用数字编号 |
| `image-text` | `title` `image` | `bullets` `caption` `imageSide` | 左文右图（`imageSide: "left"` 可左右互换） |
| `two-col` | `title` `left` `right` | — | 双栏对比，每栏 `{heading, bullets}` |
| `chart` | `title` `chart` | `insight` | 图表页，可带右侧“关键洞察” |
| `table` | `title` `columns` `rows` | `caption` | 表格页，最多 8 列、建议 ≤12 行 |
| `timeline` | `title` `steps` | — | 时间线/流程，2–8 步；≤4 步横向，≥5 步纵向 |
| `quote` | `text` | `author` | 金句/证言页 |
| `closing` | `title`（可省略） | `subtitle` | 结尾页，默认“谢谢观看” |
| `blank` | — | — | 空白页 |

**要点条目** `bullets` 可写字符串，或对象：
```json
{ "text": "主句（加粗）", "detail": "补充说明（小字，换行显示）", "level": 0 }
```
`level` 为 0–2，用于子级缩进。

**图表 `chart`**：
```json
{ "type": "bar", "categories": ["Q1","Q2","Q3","Q4"], "unit": "万元",
  "series": [ { "name": "2025", "values": [1200,1380,1520,1680] }, { "name": "2026", "values": [1450,1720,2060,2380] } ] }
```
`type` 支持 `bar` `line` `pie` `doughnut` `area`；饼图/环形图只能有一组 series。

**时间线 `steps`**：`[{ "time": "Q1", "title": "阶段名", "text": "一句话说明" }]`。

**双栏 `left` / `right`**：`{ "heading": "做对了什么", "bullets": ["...", "..."] }`。

**图片**：`image` 必须是工作区内已存在的本地图片文件路径（相对工作区或绝对路径）。不支持网络 URL，也不要把不存在或没核实的路径写进 spec；没有合适图片就改用 `bullets` / `two-col` 版式。

### 完整小例子

```json
{
  "meta": { "title": "季度复盘", "theme": "business-blue", "aspect": "16:9" },
  "slides": [
    { "layout": "cover", "title": "2026 Q3 业务复盘", "subtitle": "增长与效率", "author": "运营部", "date": "2026 年 10 月" },
    { "layout": "bullets", "title": "三个关键结论", "bullets": [
      { "text": "收入同比增长 28%", "detail": "新客户贡献六成增量" },
      { "text": "交付周期缩短 40%" }
    ], "notes": "开场用 30 秒讲完三个结论。" },
    { "layout": "chart", "title": "季度收入", "chart": { "type": "bar", "categories": ["Q1","Q2","Q3"],
      "series": [{ "name": "2026", "values": [1450, 1720, 2060] }], "unit": "万元" },
      "insight": ["连续三个季度环比增长", "Q3 首次突破 2000 万元"] },
    { "layout": "closing", "title": "谢谢", "subtitle": "欢迎交流" }
  ]
}
```

## 排版预算（`ppt_validate` 会检查）

- 页标题 ≤ 20 字（硬上限 28）；目录项 ≤ 16 字
- 每页要点 ≤ 6 条；主句 ≤ 28 字；`detail` ≤ 45 字
- 表格单元格 ≤ 16 字；图表分类 ≤ 12 个；时间线步骤说明 ≤ 30 字
- 数据必须真实；若无真实数据，不要伪造图表，改用文字说明，或在 `notes` / `caption` 中注明“示意数据”
- 一页只表达一个观点；文字放不下就拆页，不要硬塞

## 修改本插件生成的演示文稿

使用 `ppt_update`，`deckPath` 传 `.pptx` 路径（会自动读取同名 `.deck.json`）。`operations` 按顺序执行，页码为 1 起始，且指**前面操作生效后的**页码：

| op | 参数 | 说明 |
| --- | --- | --- |
| `replace_text` | `find` `replace` `slide?` | 替换文字，省略 `slide` 则全稿替换 |
| `set_title` | `slide` `text` | 改某页标题 |
| `set_notes` | `slide` `text` | 改演讲备注（`text` 为空则清除） |
| `update_slide` | `slide` `patch` | 局部合并修改某页字段；`patch.layout` 变化时按新版式重建该页 |
| `add_slide` | `after?` `data` | 在 `after` 页（1 起始，0 表示最前，省略表示末尾）之后插入 `data` 页 |
| `delete_slides` | `slides: [n]` | 删除若干页（不能删光） |
| `move_slide` | `from` `to` | 移动页 |
| `set_theme` | `theme` | 换主题并重渲染 |
| `set_meta` | `meta` | 修改 title/author/date 等元信息 |

例：`[{ "op": "update_slide", "slide": 3, "patch": { "layout": "two-col", "left": {...}, "right": {...} } }, { "op": "set_theme", "theme": "tech-navy" }]`

只改个别文字时优先用 `replace_text` / `set_title`，成本最低。`outputPath` 传新路径可另存为版本（如 `"v2.pptx"`），不覆盖原稿。

## 处理外部已有 .pptx

先判断用户意图：

- **只想看内容/总结/提取大纲** → `ppt_read`。返回结构化大纲、Markdown 和可编辑的 `draftSpec` 草稿。
- **在原稿上保真修改**（保留原设计、母版、动画）→ `ppt_external_edit`。支持 `replace_text` `set_title` `set_notes` `delete_slides` `move_slide` `add_slide{after,layout?,title?,bullets?}`。它不改变原有版式设计；需要换设计时建议用户回 PowerPoint/WPS，或走下面的重建路线。
- **想换成本插件主题重做** → `ppt_read` 拿 `draftSpec` → 整理成更合理的版式与主题 → `ppt_validate` → `ppt_create` 输出新文件（不要覆盖原稿，除非用户同意）。
- **想看效果/导出图片** → `ppt_render_preview`，返回 PDF 与逐页 PNG 路径。

`ppt_update` 与 `ppt_external_edit` 的区别：前者只针对本插件生成的带 `.deck.json` 的稿子重排重渲染；后者针对任意 `.pptx` 原位编辑。

## 错误处理

- `PPT_INVALID_SPEC` / `PPT_INVALID_ARGS`：按错误消息修正 spec 或参数后重试一次；仍失败则如实说明。
- `PPT_PATH_OUTSIDE_WORKSPACE`：改用工作区内的相对路径。
- `PPT_FILE_NOT_FOUND` / `PPT_UNSUPPORTED_FORMAT`：告知用户文件不存在或不是 `.pptx`，不要猜测路径。
- `PPT_DEPENDENCY_MISSING`：预览缺 LibreOffice/pdftoppm 时，`.pptx` 已生成可正常交付，说明无法出预览图；外部编辑缺 python-pptx 时，建议改用 `ppt_read` + `ppt_create` 重建。
- 不要把工具错误原样甩给用户，用一句业务语言说明结果与限制。
