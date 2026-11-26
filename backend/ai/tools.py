"""工具定义与执行（对应 Node 版 tools.mjs + runChatTool）。

7 个工具：read_guide / search_cases / write_docx / write_xlsx / write_pdf /
send_bulk_message / finish_task。

约束：
- 单次回答最多产出 1 份文档（MAX_DOCS_PER_REPLY）；
- 工具描述即提示词的一部分，改动描述等于改动模型行为，需要评审；
- 文档生成是 CPU 操作，统一丢进线程池。
"""

from __future__ import annotations

from typing import Any

from fastapi.concurrency import run_in_threadpool

from backend.ai import guides
from backend.core.db import fetch_all
from backend.core.util import json_load
from backend.render import generate
from backend.services import accounts, documents

MAX_DOCS_PER_REPLY = 1

TOOL_LABELS = {
    "read_guide": "查阅指导文档",
    "search_cases": "检索案例库",
    "write_docx": "生成 Word 文档",
    "write_xlsx": "生成 Excel 表格",
    "write_pdf": "生成 PDF 文档",
    "send_bulk_message": "批量发送消息",
    "finish_task": "整理结论",
}

_SECTION_SCHEMA = {
    "type": "object",
    "properties": {
        "heading": {"type": "string", "description": "小标题，例如「一、现状与问题」"},
        "paragraphs": {
            "type": "array",
            "items": {"type": "string"},
            "description": "该节正文段落，每项一段，建议 60-200 字",
        },
        "bullets": {
            "type": "array",
            "items": {"type": "string"},
            "description": "该节要点列表（分工、时间节点、风险等）",
        },
    },
    "required": ["heading"],
}

CHAT_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "read_guide",
            "description": (
                "读取内部指导文档全文（工作规范，是本系统对流程、时限、材料要求的唯一权威来源）。\n"
                "只要回答涉及具体流程步骤、分级时限、材料清单、答复口径，就必须先读对应文档。\n"
                "一次只读一篇。可用文档：\n" + guides.catalog_text()
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "description": "文档编号，例如 yishi-xieshang"}
                },
                "required": ["id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_cases",
            "description": "在本地治理案例库中检索相似案例。用户问“别人怎么做的”“有没有类似案例”时先调用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {"type": "string", "description": "关键词，多个词用空格分隔"},
                    "category": {"type": "string", "description": "可选分类过滤"},
                    "limit": {"type": "integer", "description": "返回条数，默认 5，最多 8"},
                },
                "required": ["keyword"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_docx",
            "description": "把整理好的内容写成 Word 文档，附在回答下方供预览和下载。一次回答只写一份。",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "文档主标题"},
                    "subtitle": {"type": "string", "description": "副标题，可省略"},
                    "sections": {"type": "array", "items": _SECTION_SCHEMA},
                    "filename": {"type": "string", "description": "文件名（不含扩展名）"},
                },
                "required": ["title", "sections"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_xlsx",
            "description": "把结构化数据写成 Excel，适合台账、清单、对比表。",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "表格标题"},
                    "columns": {"type": "array", "items": {"type": "string"}},
                    "rows": {
                        "type": "array",
                        "items": {"type": "array", "items": {"type": "string"}},
                    },
                    "filename": {"type": "string"},
                },
                "required": ["title", "columns", "rows"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_pdf",
            "description": "把内容写成 PDF，适合直接分发、打印或对外提交的正式材料。",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "subtitle": {"type": "string"},
                    "sections": {"type": "array", "items": _SECTION_SCHEMA},
                    "filename": {"type": "string"},
                },
                "required": ["title", "sections"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "send_bulk_message",
            "description": (
                "按部门批量发送站内消息（不是外部邮件，收件人在「消息中心」能看到）。\n"
                "必须先以 dry_run=true 调用一次拿到名单，向用户复述“发给哪些部门、共几人、带哪些附件”，"
                "得到确认后再以 dry_run=false 真正发送。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "dept_names": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "目标部门名称，含下级部门",
                    },
                    "subject": {"type": "string", "description": "标题，不超过 60 字"},
                    "body": {"type": "string", "description": "正文，不超过 1500 字"},
                    "attachment_ids": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "本次生成的文档 id，最多 5 个",
                    },
                    "dry_run": {
                        "type": "boolean",
                        "description": "true=只返回名单；false=真正发送（需用户确认后）",
                    },
                },
                "required": ["dept_names", "subject", "body"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finish_task",
            "description": "本次工作完成、无需再调用其他工具时调用，给出给用户看的一句话结论。",
            "parameters": {
                "type": "object",
                "properties": {"summary": {"type": "string"}},
                "required": ["summary"],
            },
        },
    },
]


async def _make_document(
    kind: str, args: dict, ctx: dict
) -> dict:
    if ctx.get("documents", 0) >= MAX_DOCS_PER_REPLY:
        return {
            "ok": False,
            "summary": "",
            "payload": {"error": "本次回答已经生成过一份文档，如需另一种格式请下一轮再说。"},
        }
    builder = {
        "write_docx": (generate.build_docx, generate.DOCX_MIME, "docx"),
        "write_xlsx": (generate.build_xlsx, generate.XLSX_MIME, "xlsx"),
        "write_pdf": (generate.build_pdf, generate.PDF_MIME, "pdf"),
    }[kind]
    build, mime, ext = builder
    content, filename = await run_in_threadpool(build, args)
    record = await documents.save(
        ctx["conn"],
        user_id=ctx["user"]["id"],
        conversation_id=ctx["conversation_id"],
        filename=filename,
        mime=mime,
        content=content,
        ext=ext,
    )
    ctx["documents"] = ctx.get("documents", 0) + 1
    return {
        "ok": True,
        "summary": f"已生成 {filename}",
        "document": record,
        "payload": {
            "ok": True,
            "document_id": record["id"],
            "filename": filename,
            "size": record["size"],
            "note": "文档已附在回答下方。请用一两句话说明文档包含哪些部分，不要重复全文。",
        },
    }


async def run_tool(name: str, args: dict[str, Any], ctx: dict) -> dict:
    conn = ctx["conn"]

    if name == "read_guide":
        guide = guides.read_guide(str(args.get("id") or ""))
        if not guide:
            return {
                "ok": False,
                "payload": {
                    "error": "没有这篇指导文档",
                    "available": [item["id"] for item in guides.index()],
                },
            }
        return {"ok": True, "summary": f"已读取《{guide['name']}》", "payload": guide}

    if name == "search_cases":
        keyword = str(args.get("keyword") or "").strip()
        category = str(args.get("category") or "").strip()
        limit = min(8, max(1, int(args.get("limit") or 5)))
        rows = await fetch_all(
            conn,
            "SELECT payload FROM local_cases WHERE status='approved' LIMIT 400",
        )
        hits = []
        for row in rows:
            payload = json_load(row["payload"], {}) or {}
            if category and payload.get("category") != category:
                continue
            haystack = " ".join(
                str(payload.get(key) or "")
                for key in ("title", "summary_background", "benefit", "category", "province", "city")
            )
            if keyword and not all(word in haystack for word in keyword.split()):
                continue
            hits.append(
                {
                    "id": payload.get("id"),
                    "title": payload.get("title"),
                    "category": payload.get("category"),
                    "region": " ".join(
                        filter(None, [payload.get("province"), payload.get("city"), payload.get("district")])
                    ),
                    "benefit": payload.get("benefit"),
                }
            )
            if len(hits) >= limit:
                break
        return {"ok": True, "summary": f"找到 {len(hits)} 条案例", "payload": {"cases": hits}}

    if name in ("write_docx", "write_xlsx", "write_pdf"):
        return await _make_document(name, args, ctx)

    if name == "send_bulk_message":
        attachment_ids = [str(item) for item in args.get("attachment_ids") or []][:5]
        files = []
        for doc_id in attachment_ids:
            record = await documents.find_for_user(conn, ctx["user"]["id"], doc_id)
            if record:
                files.append(
                    {
                        "id": record["id"],
                        "filename": record["filename"],
                        "ext": record["ext"],
                        "size": record["size"],
                    }
                )
        result = await accounts.bulk_send(
            conn,
            sender_id=ctx["user"]["id"],
            unit_names=[str(item) for item in args.get("dept_names") or []],
            subject=str(args.get("subject") or ""),
            body=str(args.get("body") or ""),
            dry_run=bool(args.get("dry_run", True)),
            attachments=files,
        )
        if result["dry_run"]:
            note = "这是预览，还没有真正发送。请先向用户复述部门、人数与附件，确认后再以 dry_run=false 调用一次。"
        else:
            note = "消息已写入收件人的消息中心。请用一句话告知用户已发送给哪些部门、共几人。"
        return {
            "ok": True,
            "summary": f"{'待确认' if result['dry_run'] else '已发送'}：{result['total']} 人",
            "payload": {**result, "note": note},
        }

    if name == "finish_task":
        return {"ok": True, "summary": str(args.get("summary") or ""), "payload": {"ok": True}}

    return {"ok": False, "payload": {"error": f"未知工具：{name}"}}

