# dsh-plugin-ppt（DeepSeek Harness PPT 制作插件）

用于在 DeepSeek Harness（dsh）里通过对话创建、修改、读取与预览 PowerPoint 演示文稿的插件。

- **7 个模型可见工具**：`ppt_list_themes`、`ppt_validate`、`ppt_create`、`ppt_update`、`ppt_read`、`ppt_external_edit`、`ppt_render_preview`
- **随包技能** `ppt-authoring`：教 Agent 走完“澄清需求 → 大纲 → 选主题 → 校验 → 生成 → 预览 → 交付”的完整流程
- **确定性渲染**：Agent 只写结构化 `DeckSpec` JSON，PptxGenJS 纯 Node 渲染为 `.pptx`，不依赖 Office
- **6 套内置主题、12 种版式、5 种图表、演讲者备注**
- **外部 .pptx 原位保真编辑**：python-pptx 桥保留原母版、版式与动画
- **幻灯片图片预览**：LibreOffice + pdftoppm 生成逐页 PNG 和 PDF

[English README](./README.md)

## 安装

```sh
# 从 npm 安装（发布后）
dsh plugin --profile <名称> add dsh-plugin-ppt

# 从本地目录或打包好的 tarball 安装
dsh plugin --profile <名称> add ./dsh-plugin-ppt
dsh plugin --profile <名称> add ./dsh-plugin-ppt-0.1.0.tgz
```

然后启动 profile（`dsh --profile <名称>`），对 Agent 说：“用 PPT 插件做一份 10 页的年度总结”。

环境要求：DeepSeek Harness `>=0.3.0-rc.1 <0.4.0`。运行时依赖（`pptxgenjs`、`jszip`、`fast-xml-parser`、`yaml`、`@deepseek-ai/schemastery`）随包安装；DSH 包（`@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-skill`）为 peer 依赖，由宿主提供。

### 可选系统依赖

| 功能 | 需要 | 缺失时的表现 |
| --- | --- | --- |
| `ppt_external_edit` | Python 3 + `python-pptx`（`pip install python-pptx`） | 工具返回 `PPT_DEPENDENCY_MISSING`；新建/修改/读取不受影响 |
| `ppt_render_preview` | LibreOffice（`soffice`）+ `pdftoppm`（poppler-utils） | 工具返回 `PPT_DEPENDENCY_MISSING`；`.pptx` 文件本身仍可正常使用 |

## 工具一览

| 工具 | 作用 |
| --- | --- |
| `ppt_list_themes` | 列出主题 id、版式（必填/可选字段）、画幅比例、图表类型 |
| `ppt_validate` | 校验 DeckSpec 并做排版预算检查，返回 `{ok, errors, warnings, summary}` |
| `ppt_create` | 按 DeckSpec 渲染 `.pptx` 并写入同名 `.deck.json`，返回路径、页数、警告 |
| `ppt_update` | 对本插件生成的稿应用操作（`replace_text`、`set_title`、`set_notes`、`update_slide`、`add_slide`、`delete_slides`、`move_slide`、`set_theme`、`set_meta`）后重新渲染 |
| `ppt_read` | 读取任意 `.pptx` 的标题、正文、表格、备注，返回 Markdown 大纲与可编辑的 DeckSpec 草稿 |
| `ppt_external_edit` | 对任意 `.pptx` 做原位 OOXML 编辑（`replace_text`、`set_title`、`set_notes`、`delete_slides`、`move_slide`、`add_slide`），保留原设计 |
| `ppt_render_preview` | 把 `.pptx` 转成 PDF 和逐页 PNG 缩略图 |

所有路径默认限制在会话工作区内（可用 `allowOutsideWorkspace` 放开）；所有工具都响应执行取消信号 `AbortSignal`。

## 配置

组合包层 `cordis.patch.yml` 插入一行 `ppt` 插件。可在自己 profile 的 `cordis.patch.yml` 中按 `id` 覆盖配置：

```yaml
- id: ppt
  name: dsh-plugin-ppt
  config:
    defaultTheme: tech-navy        # business-blue | minimal-ivory | tech-navy | academic-forest | warm-terracotta | elegant-plum
    workspaceDir: ''               # 会话没有工作目录时的兜底目录
    pythonPath: python3            # ppt_external_edit 使用
    sofficePath: soffice           # ppt_render_preview 使用
    pdftoppmPath: pdftoppm         # ppt_render_preview 使用
    previewDpi: 80                 # 36–200
    previewTimeoutMs: 180000
    enablePreview: true
    allowOutsideWorkspace: false
```

## DeckSpec 速览

```json
{
  "meta": { "title": "季度复盘", "theme": "business-blue", "aspect": "16:9" },
  "slides": [
    { "layout": "cover", "title": "2026 Q3 业务复盘", "subtitle": "增长与效率" },
    { "layout": "bullets", "title": "三个关键结论", "bullets": [{ "text": "收入同比增长 28%", "detail": "新客户贡献六成增量" }] },
    { "layout": "chart", "title": "季度收入", "chart": { "type": "bar", "categories": ["Q1", "Q2", "Q3"], "series": [{ "name": "2026", "values": [1450, 1720, 2060] }], "unit": "万元" }, "insight": ["连续三个季度环比增长"] },
    { "layout": "closing", "title": "谢谢" }
  ]
}
```

版式：`cover` 封面、`agenda` 目录、`section` 章节页、`bullets` 要点页、`image-text` 图文页、`two-col` 双栏对比、`chart` 图表页、`table` 表格页、`timeline` 时间线、`quote` 金句页、`closing` 结尾页、`blank` 空白页。完整字段说明见 [`skills/ppt-authoring/SKILL.md`](./skills/ppt-authoring/SKILL.md)，完整示例见 [`examples/demo-deck.json`](./examples/demo-deck.json)。

## 架构

```
lib/index.js             Cordis 入口：Config schema、注册工具与技能提供方
lib/skill.js             随包技能提供方（dsh-skill registerProvider）
lib/tools/catalog.js     ppt_list_themes、ppt_validate
lib/tools/build.js       ppt_create、ppt_update、ppt_read
lib/tools/ops.js         ppt_external_edit、ppt_render_preview
lib/core/spec.js         DeckSpec 规范化与 lint
lib/core/themes.js       6 套主题 + 版式目录
lib/core/renderer.js     DeckSpec -> pptx（PptxGenJS）
lib/core/edit.js         ppt_update 的 spec 操作
lib/core/reader.js       pptx -> 大纲（JSZip + fast-xml-parser）
lib/core/external.js     python-pptx 桥封装
lib/core/pptx_bridge.py  原位 .pptx 操作
lib/core/preview.js      soffice -> pdftoppm 预览流水线
lib/core/workspace.js    工作区路径边界
```

设计要点：

- **DeckSpec 是唯一事实来源**：模型只改 JSON，不碰 OOXML；渲染结果确定可复现。`ppt_update` 重放操作后整体重渲染。
- **两条编辑通道**：本插件生成的稿走 `ppt_update`（可改主题/版式）；外部稿走 `ppt_external_edit`（原位改内容，保留原设计）。
- **所有注册都是 Cordis effect**：插件卸载时工具与技能提供方自动撤销。

## 开发

```sh
npm install
npm test          # 41 个 node:test 用例（渲染、读取、工具、桥、预览、技能）
npm run smoke     # 渲染 examples/demo-deck.json 到 .out/demo.pptx
npm pack          # 先跑 scripts/check-files.js，再生成 dsh-plugin-ppt-0.1.0.tgz
```

## 已知限制

- `ppt_external_edit` 不能修改字体、配色或版式设计；这些需回 PowerPoint/WPS，或走 `ppt_read` → `ppt_create` 重建。
- 不下载网络图片；图片必须已存在于工作区内。
- 主题只引用字体名（微软雅黑等），不嵌入字体文件；其他机器缺少字体会自动替换。
- `ppt_read` 提取文字、表格、备注；图表与 SmartArt 不会还原成 DeckSpec 数据。
- DeepSeek Harness 处于开发者预览阶段，升级时请对照 `engines.dsh`。
