#!/usr/bin/env python3
"""In-place .pptx editing bridge for dsh-plugin-ppt (python-pptx).

Usage: python3 pptx_bridge.py <request.json>

request.json:
{
  "input": "/abs/in.pptx",
  "output": "/abs/out.pptx",
  "operations": [
    {"op": "replace_text", "find": "旧", "replace": "新", "slide": 2},   // slide optional (1-based)
    {"op": "set_title", "slide": 1, "text": "新标题"},
    {"op": "set_notes", "slide": 1, "text": "备注"},
    {"op": "delete_slides", "slides": [3, 5]},
    {"op": "move_slide", "from": 2, "to": 4},
    {"op": "add_slide", "after": 2, "layout": "Title and Content", "title": "...", "bullets": ["a", {"text":"b","level":1}], "notes": "..."}
  ]
}

Prints one JSON object to stdout: {"ok": true, "slideCount": n, "applied": [...], "slides": [{page,title}]}
Unchanged layout, masters, themes and animations are preserved because the
file is edited at the OOXML level rather than rebuilt.
"""
import json
import sys

try:
    from pptx import Presentation
except Exception as exc:  # pragma: no cover - dependency guard
    print(json.dumps({"ok": False, "error": {"code": "PPT_DEPENDENCY_MISSING", "message": f"python-pptx is not available: {exc}"}}, ensure_ascii=False))
    sys.exit(0)


def emit(payload, code=0):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()
    sys.exit(code)


def fail(message, code="PPT_EXTERNAL_EDIT_FAILED"):
    emit({"ok": False, "error": {"code": code, "message": message}})


def iter_shapes(shapes):
    for shape in shapes:
        if getattr(shape, "shape_type", None) == 6 and hasattr(shape, "shapes"):  # GROUP
            yield from iter_shapes(shape.shapes)
        else:
            yield shape


def replace_in_paragraph(p, find, repl):
    if find not in p.text:
        return 0
    hits = 0
    for r in p.runs:
        if find in r.text:
            hits += r.text.count(find)
            r.text = r.text.replace(find, repl)
    if hits == 0 and p.runs:
        full = p.text.replace(find, repl)
        hits = p.text.count(find)
        p.runs[0].text = full
        for r in p.runs[1:]:
            r.text = ""
    return hits


def replace_in_frame(tf, find, repl):
    n = 0
    for p in tf.paragraphs:
        n += replace_in_paragraph(p, find, repl)
    return n


def slide_by_no(prs, no):
    idx = int(no) - 1
    if idx < 0 or idx >= len(prs.slides):
        fail(f"slide {no} is out of range (deck has {len(prs.slides)} slides)", "PPT_INVALID_ARGS")
    return prs.slides[idx]


def pick_layout(prs, wanted):
    layouts = list(prs.slide_layouts)
    if wanted is not None:
        if isinstance(wanted, int):
            if 0 <= wanted < len(layouts):
                return layouts[wanted]
            fail(f"layout index {wanted} is out of range (0..{len(layouts) - 1})", "PPT_INVALID_ARGS")
        for layout in layouts:
            if layout.name == str(wanted):
                return layout
        lower = str(wanted).lower()
        for layout in layouts:
            if lower in layout.name.lower():
                return layout
        fail(f"layout '{wanted}' not found. Available: {[l.name for l in layouts]}", "PPT_INVALID_ARGS")
    for layout in layouts:
        name = layout.name.lower()
        if "title and content" in name or "标题和内容" in layout.name:
            return layout
    return layouts[min(1, len(layouts) - 1)]


def body_placeholder(slide):
    for ph in slide.placeholders:
        if ph.placeholder_format.idx == 0:
            continue
        if ph.has_text_frame:
            return ph
    return None


def op_replace_text(prs, op):
    find = op.get("find")
    repl = op.get("replace", "")
    if not isinstance(find, str) or find == "":
        fail("replace_text requires a non-empty 'find' string", "PPT_INVALID_ARGS")
    targets = [slide_by_no(prs, op["slide"])] if op.get("slide") is not None else list(prs.slides)
    total = 0
    touched = 0
    for slide in targets:
        for shape in iter_shapes(slide.shapes):
            if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
                n = replace_in_frame(shape.text_frame, find, repl)
                total += n
                touched += 1 if n else 0
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    for cell in row.cells:
                        n = replace_in_frame(cell.text_frame, find, repl)
                        total += n
                        touched += 1 if n else 0
    return {"op": "replace_text", "replacements": total, "shapesTouched": touched}


def op_set_title(prs, op):
    slide = slide_by_no(prs, op["slide"])
    text = op.get("text", "")
    title = slide.shapes.title
    if title is None:
        fail(f"slide {op['slide']} has no title placeholder; use add_slide or replace_text instead", "PPT_EXTERNAL_EDIT_FAILED")
    title.text_frame.text = str(text)
    return {"op": "set_title", "slide": int(op["slide"])}


def op_set_notes(prs, op):
    slide = slide_by_no(prs, op["slide"])
    slide.notes_slide.notes_text_frame.text = str(op.get("text", ""))
    return {"op": "set_notes", "slide": int(op["slide"])}


def op_delete_slides(prs, op):
    numbers = op.get("slides")
    if not isinstance(numbers, list) or not numbers:
        fail("delete_slides requires a non-empty 'slides' array", "PPT_INVALID_ARGS")
    sld_ids = prs.slides._sldIdLst
    xml_slides = list(sld_ids)
    count = len(xml_slides)
    for no in numbers:
        if not isinstance(no, int) or no < 1 or no > count:
            fail(f"delete_slides: slide {no!r} is out of range (1..{count})", "PPT_INVALID_ARGS")
    for no in sorted(set(numbers), reverse=True):
        el = xml_slides[no - 1]
        r_id = el.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
        prs.part.drop_rel(r_id)
        sld_ids.remove(el)
    return {"op": "delete_slides", "deleted": sorted(set(numbers), reverse=True)}


def op_move_slide(prs, op):
    src = op.get("from")
    dst = op.get("to")
    sld_ids = prs.slides._sldIdLst
    xml_slides = list(sld_ids)
    count = len(xml_slides)
    if not isinstance(src, int) or not isinstance(dst, int) or not (1 <= src <= count) or not (1 <= dst <= count):
        fail(f"move_slide requires 1-based 'from' and 'to' within 1..{count}", "PPT_INVALID_ARGS")
    el = xml_slides[src - 1]
    sld_ids.remove(el)
    sld_ids.insert(dst - 1, el)
    return {"op": "move_slide", "from": src, "to": dst}


def op_add_slide(prs, op):
    layout = pick_layout(prs, op.get("layout"))
    slide = prs.slides.add_slide(layout)
    title_text = op.get("title")
    if title_text is not None and slide.shapes.title is not None:
        slide.shapes.title.text_frame.text = str(title_text)
    bullets = op.get("bullets") or []
    if bullets:
        body = body_placeholder(slide)
        if body is not None:
            tf = body.text_frame
            tf.clear()
            for i, item in enumerate(bullets):
                text = item if isinstance(item, str) else str(item.get("text", ""))
                level = 0 if isinstance(item, str) else int(item.get("level", 0) or 0)
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.text = text
                p.level = min(4, max(0, level))
        else:
            from pptx.util import Emu
            left = int(prs.slide_width * 0.07)
            top = int(prs.slide_height * 0.25)
            width = int(prs.slide_width * 0.86)
            height = int(prs.slide_height * 0.62)
            box = slide.shapes.add_textbox(Emu(left), Emu(top), Emu(width), Emu(height))
            tf = box.text_frame
            tf.word_wrap = True
            for i, item in enumerate(bullets):
                text = item if isinstance(item, str) else str(item.get("text", ""))
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.text = text
    if op.get("notes"):
        slide.notes_slide.notes_text_frame.text = str(op["notes"])
    after = op.get("after")
    if after is not None:
        sld_ids = prs.slides._sldIdLst
        xml_slides = list(sld_ids)
        el = xml_slides[-1]
        sld_ids.remove(el)
        sld_ids.insert(int(after), el)  # after <n> => insert at index n (0-based)
    return {"op": "add_slide", "after": op.get("after"), "page": int(op["after"]) + 1 if isinstance(op.get("after"), int) else len(prs.slides)}


OPS = {
    "replace_text": op_replace_text,
    "set_title": op_set_title,
    "set_notes": op_set_notes,
    "delete_slides": op_delete_slides,
    "move_slide": op_move_slide,
    "add_slide": op_add_slide,
}


def summarize(prs):
    out = []
    for i, slide in enumerate(prs.slides):
        title = ""
        if slide.shapes.title is not None and slide.shapes.title.has_text_frame:
            title = slide.shapes.title.text_frame.text.strip()
        out.append({"page": i + 1, "title": title or f"Slide {i + 1}"})
    return out


def main():
    if len(sys.argv) != 2:
        fail("usage: pptx_bridge.py <request.json>", "PPT_INVALID_ARGS")
    try:
        with open(sys.argv[1], "r", encoding="utf-8") as fh:
            req = json.load(fh)
    except Exception as exc:
        fail(f"cannot read request: {exc}", "PPT_INVALID_ARGS")
    input_path = req.get("input")
    output_path = req.get("output") or input_path
    operations = req.get("operations")
    if not input_path or not isinstance(operations, list):
        fail("request needs 'input' and 'operations'", "PPT_INVALID_ARGS")
    try:
        prs = Presentation(input_path)
    except Exception as exc:
        fail(f"cannot open {input_path}: {exc}", "PPT_UNSUPPORTED_FORMAT")
    applied = []
    for op in operations:
        if not isinstance(op, dict) or op.get("op") not in OPS:
            fail(f"unknown operation {op!r}. Supported: {sorted(OPS)}", "PPT_INVALID_ARGS")
        applied.append(OPS[op["op"]](prs, op))
    try:
        prs.save(output_path)
    except Exception as exc:
        fail(f"cannot save {output_path}: {exc}")
    emit({"ok": True, "slideCount": len(prs.slides), "applied": applied, "slides": summarize(prs)})


if __name__ == "__main__":
    main()
