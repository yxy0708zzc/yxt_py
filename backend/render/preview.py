"""预览转换器：把已归档的文档转成浏览器能直接看的形式。

- docx  -> mammoth 转 HTML（转换为纯 HTML 片段，不含脚本）；
- xlsx  -> 读表格转 HTML 表格；
- pdf   -> 不转换，直接 inline 返回，交给浏览器内置查看器。

与 generate.py 的分工：generate 是"写"，preview 是"读"；两者都不碰数据库。
"""

from __future__ import annotations

import html
from pathlib import Path

MAX_PREVIEW_ROWS = 200


def preview_docx(path: Path) -> str:
    import mammoth

    with path.open("rb") as handle:
        result = mammoth.convert_to_html(handle)
    return result.value or "<p>（文档内容为空）</p>"


def preview_xlsx(path: Path) -> str:
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True, data_only=True)
    parts: list[str] = ["<table>"]
    for index, sheet in enumerate(workbook.worksheets):
        parts.append(f"<caption>{html.escape(sheet.title)}</caption>")
        for row_index, row in enumerate(sheet.iter_rows(values_only=True)):
            if row_index >= MAX_PREVIEW_ROWS:
                parts.append(f"<tr><td>…（仅显示前 {MAX_PREVIEW_ROWS} 行）</td></tr>")
                break
            cells = []
            for value in row:
                tag = "th" if row_index == 0 else "td"
                text = "" if value is None else html.escape(str(value))
                cells.append(f"<{tag}>{text}</{tag}>")
            parts.append("<tr>" + "".join(cells) + "</tr>")
    parts.append("</table>")
    workbook.close()
    return "".join(parts)


def preview_html(path: Path, ext: str) -> str:
    if ext == "xlsx":
        return preview_xlsx(path)
    return preview_docx(path)
