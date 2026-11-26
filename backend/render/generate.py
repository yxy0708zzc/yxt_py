"""文档生成器：把结构化内容渲染成 docx / xlsx / pdf 字节流。

为什么放在 render/ 而不是 services/：
- 这是"技术能力"（格式渲染），不是业务流程；
- 只认输入结构，不认识用户、数据库、对话。

输入约定：
    doc = {
        "title": str, "subtitle": str,
        "sections": [{"heading": str, "paragraphs": [str], "bullets": [str]}],
        "columns": [str], "rows": [[str]],
        "filename": str,
    }

实现要点：
- docx：python-docx，中文字体需同时设置 ascii 与 eastAsia；
- xlsx：openpyxl，首行合并标题、表头加粗、列宽固定；
- pdf：reportlab + STSong-Light（内置中文 CID 字体，无需外部字体文件）。
- 纯 CPU 操作，调用方必须放到线程池执行。
"""

from __future__ import annotations

import io
import re
from typing import Any

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PDF_MIME = "application/pdf"

CN_FONT = "宋体"
_ILLEGAL = re.compile(r'[\\/:*?"<>|\r\n\t]+')


def safe_filename(name: str, ext: str, fallback: str = "文档") -> str:
    base = _ILLEGAL.sub("", str(name or "").strip()) or fallback
    return f"{base[:60]}.{ext.lstrip('.')}"


def _sections(doc: dict[str, Any]) -> list[dict]:
    return [item for item in (doc.get("sections") or []) if isinstance(item, dict)]


# ---------------------------------------------------------------- docx


def build_docx(doc: dict[str, Any]) -> tuple[bytes, str]:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Pt

    document = Document()
    style = document.styles["Normal"]
    style.font.name = CN_FONT
    style.font.size = Pt(11)
    style.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)

    heading = document.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = heading.add_run(str(doc.get("title") or "文档"))
    run.bold = True
    run.font.size = Pt(18)
    run.font.name = CN_FONT
    run._element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)

    subtitle = str(doc.get("subtitle") or "").strip()
    if subtitle:
        line = document.add_paragraph()
        line.alignment = WD_ALIGN_PARAGRAPH.CENTER
        line.add_run(subtitle).font.size = Pt(10)

    for section in _sections(doc):
        name = str(section.get("heading") or "").strip()
        if name:
            document.add_heading(name, level=2)
        for paragraph in section.get("paragraphs") or []:
            text = str(paragraph or "").strip()
            if text:
                document.add_paragraph(text)
        for bullet in section.get("bullets") or []:
            text = str(bullet or "").strip()
            if text:
                document.add_paragraph(text, style="List Bullet")

    buffer = io.BytesIO()
    document.save(buffer)
    name = doc.get("filename") or doc.get("title") or "文档"
    return buffer.getvalue(), safe_filename(name, "docx")


# ---------------------------------------------------------------- xlsx


def build_xlsx(doc: dict[str, Any]) -> tuple[bytes, str]:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "数据"

    headers = [str(column or "") for column in doc.get("columns") or []]
    width = max(1, len(headers))
    sheet.merge_cells(start_row=1, start_column=1, end_row=1, end_column=width)
    title_cell = sheet.cell(row=1, column=1, value=str(doc.get("title") or "表格"))
    title_cell.font = Font(size=14, bold=True)
    title_cell.alignment = Alignment(horizontal="center", vertical="center")

    fill = PatternFill("solid", fgColor="F2E9EA")
    for index, name in enumerate(headers, start=1):
        cell = sheet.cell(row=2, column=index, value=name)
        cell.font = Font(bold=True)
        cell.fill = fill
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for row_index, row in enumerate(doc.get("rows") or [], start=3):
        values = list(row or [])
        for column_index in range(width):
            value = values[column_index] if column_index < len(values) else ""
            sheet.cell(row=row_index, column=column_index + 1, value=str(value))

    for index in range(1, width + 1):
        column = sheet.cell(row=2, column=index).column_letter
        sheet.column_dimensions[column].width = 18

    buffer = io.BytesIO()
    workbook.save(buffer)
    name = doc.get("filename") or doc.get("title") or "表格"
    return buffer.getvalue(), safe_filename(name, "xlsx")


# ---------------------------------------------------------------- pdf


def _cjk_font() -> str:
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont

    name = "STSong-Light"
    if name not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(UnicodeCIDFont(name))
    return name


def build_pdf(doc: dict[str, Any]) -> tuple[bytes, str]:
    from reportlab.lib.enums import TA_CENTER
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    font = _cjk_font()
    base = getSampleStyleSheet()
    styles = {
        "title": ParagraphStyle(
            "YxtTitle", parent=base["Title"], fontName=font, fontSize=18, leading=26,
            alignment=TA_CENTER, spaceAfter=6,
        ),
        "subtitle": ParagraphStyle(
            "YxtSub", parent=base["Normal"], fontName=font, fontSize=9, leading=14,
            alignment=TA_CENTER, textColor="#888888", spaceAfter=12,
        ),
        "heading": ParagraphStyle(
            "YxtHeading", parent=base["Heading2"], fontName=font, fontSize=13,
            leading=20, spaceBefore=10, spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "YxtBody", parent=base["Normal"], fontName=font, fontSize=10.5,
            leading=18, firstLineIndent=21, spaceAfter=4,
        ),
        "bullet": ParagraphStyle(
            "YxtBullet", parent=base["Normal"], fontName=font, fontSize=10.5,
            leading=18, leftIndent=14, spaceAfter=2,
        ),
    }

    buffer = io.BytesIO()
    template = SimpleDocTemplate(
        buffer, pagesize=A4,
        leftMargin=22 * mm, rightMargin=22 * mm, topMargin=20 * mm, bottomMargin=20 * mm,
    )
    flow: list[Any] = [Paragraph(str(doc.get("title") or "文档"), styles["title"])]
    subtitle = str(doc.get("subtitle") or "").strip()
    if subtitle:
        flow.append(Paragraph(subtitle, styles["subtitle"]))
    for section in _sections(doc):
        name = str(section.get("heading") or "").strip()
        if name:
            flow += [Spacer(1, 4), Paragraph(name, styles["heading"])]
        for paragraph in section.get("paragraphs") or []:
            text = str(paragraph or "").strip()
            if text:
                flow.append(Paragraph(text, styles["body"]))
        for bullet in section.get("bullets") or []:
            text = str(bullet or "").strip()
            if text:
                flow.append(Paragraph(f"· {text}", styles["bullet"]))
    template.build(flow)
    name = doc.get("filename") or doc.get("title") or "文档"
    return buffer.getvalue(), safe_filename(name, "pdf")

