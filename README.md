# dsh-plugin-ppt

DeepSeek Harness (dsh) plugin for creating, editing, reading and previewing PowerPoint decks.

- **7 model-facing tools**: `ppt_list_themes`, `ppt_validate`, `ppt_create`, `ppt_update`, `ppt_read`, `ppt_external_edit`, `ppt_render_preview`
- **Bundled skill** `ppt-authoring` teaching the agent the full authoring workflow
- **Deterministic rendering** from a structured `DeckSpec` JSON with PptxGenJS (pure Node, no Office required)
- **6 built-in themes**, 12 layouts, 5 chart types, speaker notes
- **In-place editing** of external `.pptx` files through python-pptx (keeps masters, layouts, animations)
- **Slide image previews** through LibreOffice + pdftoppm

[中文说明](./README.zh.md)

## Install

```sh
# From npm (once published)
dsh plugin --profile <name> add dsh-plugin-ppt

# From a local checkout or the packed tarball
dsh plugin --profile <name> add ./dsh-plugin-ppt
dsh plugin --profile <name> add ./dsh-plugin-ppt-0.1.0.tgz
```

Then start the profile (`dsh --profile <name>`) and ask: “用 PPT 插件做一份 10 页的年度总结”.

Requirements: DeepSeek Harness `>=0.3.0-rc.1 <0.4.0`. Runtime dependencies (`pptxgenjs`, `jszip`, `fast-xml-parser`, `yaml`, `@deepseek-ai/schemastery`) are installed with the package. DSH packages (`@deepseek-ai/cordis`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-skill`) are peer dependencies provided by the host.

### Optional system dependencies

| Feature | Needs | Missing behaviour |
| --- | --- | --- |
| `ppt_external_edit` | Python 3 + `python-pptx` (`pip install python-pptx`) | Tool returns `PPT_DEPENDENCY_MISSING`; create/update/read still work |
| `ppt_render_preview` | LibreOffice (`soffice`) + `pdftoppm` (poppler-utils) | Tool returns `PPT_DEPENDENCY_MISSING`; the `.pptx` itself still works |

## Tools

| Tool | What it does |
| --- | --- |
| `ppt_list_themes` | Lists theme ids, layouts (required/optional fields), aspects, chart types |
| `ppt_validate` | Validates a DeckSpec and lints layout budgets; returns `{ok, errors, warnings, summary}` |
| `ppt_create` | Renders a DeckSpec to `.pptx` and writes a sidecar `.deck.json`; returns path, slide count, warnings |
| `ppt_update` | Applies ops (`replace_text`, `set_title`, `set_notes`, `update_slide`, `add_slide`, `delete_slides`, `move_slide`, `set_theme`, `set_meta`) to a deck created by `ppt_create` and re-renders |
| `ppt_read` | Extracts outline/titles/lines/tables/notes from any `.pptx`; returns markdown outline and a draft DeckSpec |
| `ppt_external_edit` | In-place OOXML edit of any `.pptx` (`replace_text`, `set_title`, `set_notes`, `delete_slides`, `move_slide`, `add_slide`) preserving the original design |
| `ppt_render_preview` | Converts `.pptx` to PDF + per-slide PNG images |

All paths are confined to the session workspace unless `allowOutsideWorkspace` is enabled. Every tool honors the execution `AbortSignal`.

## Configuration

Bundle layer `cordis.patch.yml` inserts one row. Override its `config` in your profile's `cordis.patch.yml`:

```yaml
- id: ppt
  name: dsh-plugin-ppt
  config:
    defaultTheme: tech-navy        # business-blue | minimal-ivory | tech-navy | academic-forest | warm-terracotta | elegant-plum
    workspaceDir: ''               # fallback cwd when the session has no working directory
    pythonPath: python3            # for ppt_external_edit
    sofficePath: soffice           # for ppt_render_preview
    pdftoppmPath: pdftoppm         # for ppt_render_preview
    previewDpi: 80                 # 36–200
    previewTimeoutMs: 180000
    enablePreview: true
    allowOutsideWorkspace: false
```

## DeckSpec in one glance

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

Layouts: `cover`, `agenda`, `section`, `bullets`, `image-text`, `two-col`, `chart`, `table`, `timeline`, `quote`, `closing`, `blank`. Full reference lives in [`skills/ppt-authoring/SKILL.md`](./skills/ppt-authoring/SKILL.md). A complete example is in [`examples/demo-deck.json`](./examples/demo-deck.json).

## Architecture

```
lib/index.js             Cordis entry: Config schema, registers tools + skill provider
lib/skill.js             Bundled skill provider (dsh-skill registerProvider)
lib/tools/catalog.js     ppt_list_themes, ppt_validate
lib/tools/build.js       ppt_create, ppt_update, ppt_read
lib/tools/ops.js         ppt_external_edit, ppt_render_preview
lib/core/spec.js         DeckSpec normalize + lint
lib/core/themes.js       6 themes + layout catalog
lib/core/renderer.js     DeckSpec -> pptx (PptxGenJS)
lib/core/edit.js         DeckSpec operations for ppt_update
lib/core/reader.js       pptx -> outline (JSZip + fast-xml-parser)
lib/core/external.js     python-pptx bridge wrapper
lib/core/pptx_bridge.py  in-place .pptx operations
lib/core/preview.js      soffice -> pdftoppm preview pipeline
lib/core/workspace.js    workspace path boundary
```

Design choices:

- **DeckSpec as the single source of truth.** The model edits JSON, never OOXML; rendering is deterministic. `ppt_update` replays spec operations and re-renders.
- **Two editing lanes.** Plugin-generated decks use `ppt_update` (spec-level, can change theme/layout). External decks use `ppt_external_edit` (in-place OOXML, preserves original design).
- **All registrations are Cordis effects.** Disposing the plugin fiber unregisters every tool and the skill provider.

## Development

```sh
npm install
npm test          # generates assets/sample-scene.png if missing, then runs 41 node:test cases
npm run smoke     # render examples/demo-deck.json to .out/demo.pptx
npm pack          # generates the sample asset, runs scripts/check-files.js, builds the tarball
```

The demo image `assets/sample-scene.png` is not committed as a binary; `scripts/generate-sample-asset.js` draws it procedurally (pure Node, no dependencies) before tests, smoke runs and packing.

## Known limitations

- `ppt_external_edit` cannot change fonts, colors or layout design; those need PowerPoint/WPS or a rebuild via `ppt_read` → `ppt_create`.
- Remote image URLs are not fetched; images must exist inside the workspace.
- Themes reference font names (`Microsoft YaHei`, etc.) without embedding font files; other machines substitute fonts if absent.
- `ppt_read` extracts text, tables and notes — charts and SmartArt are not converted back into DeckSpec data.
- DeepSeek Harness is in developer preview; pin `engines.dsh` when upgrading.
