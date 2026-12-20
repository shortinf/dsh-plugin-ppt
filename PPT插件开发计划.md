# DeepSeek Harness PPT 制作插件开发计划

插件名（暂定）：`dsh-plugin-ppt` · 目标平台：DeepSeek Harness（dsh）0.1.2-rc.1（Developer Preview）

---

## 1. 目标与范围

让 DSH Agent 在对话中完成 PPT 全流程：**需求 → 大纲 → 主题版式 → 生成 .pptx → 修改迭代 → 交付**。

**MVP 范围（本期做）**
- 从主题/大纲/一段文字生成完整 .pptx（16:9 / 4:3，中文友好）
- 内置 4–6 套主题（商务、科技、学术、简约），统一字体、配色、版式
- 支持页型：封面、目录、章节页、要点页、图文页、双栏对比、数据图表页、结尾页
- 对**本插件生成的演示文稿**进行增页、删页、改文字、换主题、调顺序
- 读取已有 .pptx 的文字与结构（提取大纲，供改写/重排后重新生成）
- **原位编辑外部已有 .pptx**（通过 python-pptx 桥保留原母版/版式/动画：改文字、删页、调序、追加页）
- **幻灯片图片预览**（LibreOffice headless 渲染缩略图，供质检与交付展示）
- 随包 Skill（SKILL.md）：教会 Agent 标准工作流与质检规则；按 npm 包分发，支持 `dsh plugin add`

**明确不做（本期）**
- 外部 .pptx 的版式重设计（原位编辑只保真改内容，不重排原有元素）
- 动画/切换效果制作、音视频嵌入、Keynote/WPS 专有格式
- 在线协作、云端渲染服务（预览在本地完成）

## 2. 平台调研结论（已核实）

- DSH 是 Cordis 驱动的"一切皆插件"运行时，Node.js ≥22，`npx @deepseek-ai/dsh web` 启动，MIT 开源。
- 工具插件标准写法：`export const inject = ['tools']` + `apply(ctx)` 内 `ctx.tools.register(defineTool({...}))`（`@deepseek-ai/dsh-tools`），含 `parameters`（JSON Schema）、`output.schema/render`、`execute(args, exec)`。
- 所有注册须是可逆 effect（`ctx.effect()` 返回 disposer），支持热重载/卸载；工具执行须响应 `exec.signal` 取消。
- Skill 通过 SKILL.md 随插件分发，Agent 按需加载。
- 调试可用 `scratch-plugin/cordis.yml` + `dsh web --patch` 免打包快速验证；正式分发走 `dsh plugin add` / npm 包。
- **Preview 阶段 API 变动快：锁定 dsh 0.1.2-rc.1 / cordis 4.0.2 基线开发**，升级单独适配。

参考：官方文档 deepseek-harness.github.io/deepseek-harness（Cordis Primer、defineTool）、github.com/deepseek-ai/deepseek-harness。

## 3. 架构设计

```
dsh-plugin-ppt/
├── package.json            # npm 包，peerDep: @deepseek-ai/cordis
├── cordis.yml              # 插件装载配置（含 config schema）
├── src/
│   ├── index.ts            # apply(ctx)：注册工具 + Skill + 配置
│   ├── tools/              # 每个工具一个文件（defineTool）
│   ├── core/
│   │   ├── spec.ts         # DeckSpec 中间表示 + JSON Schema 校验
│   │   ├── renderer.ts     # DeckSpec → pptx（PptxGenJS）
│   │   ├── reader.ts       # 已有 pptx → 结构/文本提取（unzip+XML解析）
│   │   └── themes.ts       # 内置主题定义
│   └── utils/              # 路径边界、输出限幅、错误码
├── skills/ppt-authoring/SKILL.md
└── tests/
```

**核心决策**
1. **中间表示 DeckSpec（deck.json）**：主题 + 逐页结构化描述（页型/标题/要点/图表数据/图片引用）。Agent 只操作 JSON，渲染确定性输出，改稿=改 spec 重渲染，避免直接操作 OOXML 的脆弱性。
2. **渲染引擎选 PptxGenJS**：纯 Node、零系统依赖，与 DSH 运行时天然契合；支持文本/形状/表格/图表/图片，满足 MVP 全部页型。python-pptx 桥接（读改外部 pptx 更強）列为 v2 可选项，不引入 MVP 依赖。
3. **读取已有 pptx**：JSZip + fast-xml-parser 解析 slide XML，提取标题/正文/备注/页序为 DeckSpec 草稿；明确告知用户"重排重建"而非原位编辑。

**工具清单（模型可见 API）**

| 工具 | 功能 | 关键参数 |
| --- | --- | --- |
| `ppt_create` | 从 DeckSpec 生成 .pptx | spec（或 outline+theme 简化模式）、outputPath |
| `ppt_update` | 改页/增删页/换主题/调序后重渲染 | deckPath、operations[] |
| `ppt_read` | 提取已有 .pptx 大纲与文本 | path、maxSlides |
| `ppt_list_themes` | 返回主题与页型能力清单 | — |
| `ppt_validate` | 渲染前质检：溢出/空页/图片缺失 | spec |

安全与规范：所有路径限制在会话 workspace 内；输出限幅（大纲提取截断）；`exec.signal` 贯穿渲染；结构化错误码（文件不存在/越界/spec 非法）；注册全部走可逆 effect。

**随包 Skill 工作流**：澄清受众页数 → 生成大纲并确认 → 选主题 → 产出 DeckSpec → `ppt_validate` → `ppt_create` → 汇报页数与路径；改稿走 `ppt_update` 最小操作。内置质检规则：单页要点 ≤6 条、每条 ≤2 行、标题 ≤20 字等。

## 4. 里程碑

| 阶段 | 内容 | 交付 | 预估 |
| --- | --- | --- | --- |
| M1 骨架+核心链路 | 脚手架、DeckSpec schema、PptxGenJS 渲染器、`ppt_create`/`ppt_list_themes`，cordis.yml patch 跑通 | 一句话生成 10 页中文 PPT | 2–3 天 |
| M2 编辑与读取 | `ppt_update`/`ppt_read`/`ppt_validate`、4–6 套主题、图表/图片页 | 改稿与旧稿重建可用 | 2–3 天 |
| M3 Skill 与打包 | SKILL.md 工作流、质检规则、单测+集成测试、npm 打包、README | `dsh plugin add` 可安装 | 1–2 天 |
| M4 增强（已确认纳入） | python-pptx 桥（外部稿原位编辑）、LibreOffice 缩略图预览、PDF 导出 | 外部稿可保真修改、可出预览图 | 2–3 天 |

## 5. 测试与验收

- **单元测试**：spec 校验、渲染快照（页数/文本存在性）、reader 对典型 pptx 的提取正确率。
- **集成测试**：DSH Standard 模式下经 `--patch` 装载，验证工具出现在工具列表、可被模型正确调用、取消与热重载不泄漏。
- **端到端用例**：① "做一份 10 页的年度总结 PPT"；② "第 3 页改成双栏对比并换科技主题"；③ "读这份 pptx 提取大纲重做成简约风"。产物用 PowerPoint/WPS 打开无修复提示、中文无乱码、无文本溢出。

## 6. 风险与对策

- **DSH preview API 破坏性变更**：锁版本基线，适配层隔离 defineTool/注册调用。
- **中文字体**：pptx 只引用字体名不嵌入，默认用微软雅黑+回退链，README 说明跨机显示差异。
- **排版溢出**：PptxGenJS 不自动缩排，靠 spec 层字数约束 + `ppt_validate` 兜底。
- **外部 pptx 编辑预期管理**：MVP 明确"提取重建"语义，工具描述与 Skill 中写清，避免用户误以为原位编辑。

## 7. 已确认决策（用户回复"都要"，全部纳入）

1. **外部已有 pptx 保真编辑**：引入 python-pptx 桥，原位修改文字/删页/调序，保留原母版与版式；工具在缺少 Python 环境时返回明确缺失提示。
2. **幻灯片图片预览**：引入 LibreOffice headless（soffice → PDF → 逐页 PNG），生成缩略图供质检与展示；可通过配置关闭。
3. **分发方式**：按 npm 包准备（`dsh.bundle` 清单 + `cordis.patch.yml`），支持 `dsh plugin add`，同时可 `npm pack` 本地 tarball 安装。
