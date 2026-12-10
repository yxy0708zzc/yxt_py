"""工具定义与执行（对应 Node 版 tools.mjs + runChatTool）。

8 个工具：read_guide / search_cases / search_laws / write_docx /
write_xlsx / write_pdf / send_bulk_message / finish_task。

三个资料库各一个查询入口，全部写在本文件：
- 指导文档：MySQL `guides`，按编号整篇读；
- 案例库：MySQL `local_cases`，关键词/分类检索；
- 法律库：MySQL `laws`，关键词/分类检索，一次带回命中条文段落。

新增资料库时照此办理：一个工具 + 一个 `_search_xxx()` 函数 + 一张表（或一类文件），
不要另外拆 service；写入与批量导入放 `ops/`。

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

# 一次检索最多扫多少行（两个库都小，全表过滤即可）
_SEARCH_ROW_LIMIT = 500
# 法律库每条命中最多带回的正文：3 个匹配段落、总计不超过 1500 字
_LAW_EXCERPT_CHARS = 1500
_LAW_EXCERPT_PARAGRAPHS = 3

TOOL_LABELS = {
    "read_guide": "查阅指导文档",
    "search_cases": "检索案例库",
    "search_laws": "检索法律库",
    "write_docx": "生成 Word 文档",
    "write_xlsx": "生成 Excel 表格",
    "write_pdf": "生成 PDF 文档",
    "send_bulk_message": "批量发送消息",
    "ask_user": "向用户确认信息",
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

GUIDE_TOOL_HEAD = (
    "读取内部指导文档全文（工作规范，是本系统对流程、时限、材料要求的唯一权威来源）。\n"
    "只要回答涉及具体流程步骤、分级时限、材料清单、答复口径，就必须先读对应文档。\n"
    "一次只读一篇。可用文档：\n"
)

CHAT_TOOLS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "read_guide",
            # 清单来自数据库，随请求拼接，见 build_chat_tools()
            "description": GUIDE_TOOL_HEAD,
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
            "name": "search_laws",
            "description": (
                "在法律法规库中检索条文（法律、行政法规、部门规章、地方政策）。\n"
                "回答涉及法律依据、权利义务、处罚标准、法定时限时必须先检索，不要凭记忆引法条。\n"
                "一次调用就返回命中条目及对应条文段落；keyword 留空可先列出库内全部条目。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {"type": "string", "description": "关键词，多个词用空格分隔；留空则列目录"},
                    "category": {"type": "string", "description": "可选种类，如 法律 / 行政法规 / 部门规章 / 地方政策"},
                    "limit": {"type": "integer", "description": "返回条数，默认 5，最多 8"},
                },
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
            "name": "ask_user",
            "description": (
                "关键信息缺失、且指导文档、法律库、案例库与使用人资料里都查不到时，向用户提一个问题卡片。\n"
                "卡片可以包含 1-5 个问题，用户可以逐题作答或跳过，每题可以给 2-5 个选项，也可以自己填写。\n"
                "调用后本轮立即结束，不要再输出正文；等待用户提交后会有新一轮消息。\n"
                "能查到的不要问；能在回复里写成假设的不要问；同一轮只调用一次。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "intro": {
                        "type": "string",
                        "description": "卡片标题区的一句话，例如「为了给你更贴合的建议，先确认几件事」",
                    },
                    "questions": {
                        "type": "array",
                        "description": "要问的问题，最多 5 个，按重要性排序",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {"type": "string", "description": "短编号，例如 q1"},
                                "question": {"type": "string", "description": "一句话问题，不超过 40 字"},
                                "why": {"type": "string", "description": "可选：为什么需要这个信息"},
                                "options": {
                                    "type": "array",
                                    "description": "2-5 个选项，label 尽量短（不超过 12 字）",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "label": {"type": "string"},
                                            "value": {
                                                "type": "string",
                                                "description": "回传给模型的值，缺省等于 label",
                                            },
                                        },
                                        "required": ["label"],
                                    },
                                },
                                "multiSelect": {
                                    "type": "boolean",
                                    "description": "是否允许多选，默认 false",
                                },
                                "allowCustom": {
                                    "type": "boolean",
                                    "description": "是否允许用户自己填写，默认 true",
                                },
                                "customHint": {
                                    "type": "string",
                                    "description": "填空框提示词，默认「其他情况，请补充…」",
                                },
                            },
                            "required": ["question", "options"],
                        },
                    },
                },
                "required": ["questions"],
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


async def build_chat_tools(conn: Any = None) -> list[dict]:
    """返回本次请求用的工具列表：read_guide 的描述里带上数据库当前的文档清单。

    清单会随 `guides` 表变化，所以每次请求前刷新一次（一次小查询），
    改库/新增文档不重启也能立刻出现在工具描述里。
    """
    await guides.refresh(conn)
    catalog = guides.catalog_text()
    built: list[dict] = []
    for item in CHAT_TOOLS:
        function = item["function"]
        if function["name"] == "read_guide":
            built.append(
                {
                    **item,
                    "function": {
                        **function,
                        "description": GUIDE_TOOL_HEAD + (catalog or "（目录为空，暂无可用文档）"),
                    },
                }
            )
        else:
            built.append(item)
    return built


# ---------------------------------------------------------------- 资料库检索
# 三个库的查询逻辑都写在这里，新增资料库照此增加一个 _search_xxx() 即可。


def _keyword_hit(haystack: str, keyword: str) -> bool:
    """关键词全部命中才算命中，多个词用空格分隔。"""
    words = [word for word in str(keyword or "").split() if word]
    return all(word in haystack for word in words)


async def _search_cases(
    conn: Any, keyword: str, category: str, limit: int
) -> list[dict[str, Any]]:
    rows = await fetch_all(
        conn,
        "SELECT payload FROM local_cases WHERE status='approved' LIMIT :limit",
        {"limit": _SEARCH_ROW_LIMIT},
    )
    hits: list[dict[str, Any]] = []
    for row in rows:
        payload = json_load(row["payload"], {}) or {}
        if category and payload.get("category") != category:
            continue
        haystack = " ".join(
            str(payload.get(key) or "")
            for key in ("title", "summary_background", "benefit", "category", "province", "city")
        )
        if not _keyword_hit(haystack, keyword):
            continue
        hits.append(
            {
                "id": payload.get("id"),
                "title": payload.get("title"),
                "category": payload.get("category"),
                "region": " ".join(
                    filter(
                        None,
                        [
                            payload.get("province"),
                            payload.get("city"),
                            payload.get("district"),
                        ],
                    )
                ),
                "benefit": payload.get("benefit"),
            }
        )
        if len(hits) >= limit:
            break
    return hits


def _law_excerpt(content: str, keyword: str) -> str:
    """优先返回命中关键词的段落，最多 3 段。"""
    if not keyword:
        return content[:_LAW_EXCERPT_CHARS]
    words = [word for word in keyword.split() if word]
    matched = [
        paragraph.strip()
        for paragraph in content.split("\n\n")
        if paragraph.strip() and all(word in paragraph for word in words)
    ]
    if not matched:
        return content[:_LAW_EXCERPT_CHARS]
    return "\n\n".join(matched[:_LAW_EXCERPT_PARAGRAPHS])[:_LAW_EXCERPT_CHARS]


async def _search_laws(
    conn: Any, keyword: str, category: str, limit: int
) -> list[dict[str, Any]]:
    rows = await fetch_all(
        conn,
        "SELECT * FROM laws WHERE status='active' ORDER BY updated_at DESC LIMIT :limit",
        {"limit": _SEARCH_ROW_LIMIT},
    )
    hits: list[dict[str, Any]] = []
    for row in rows:
        if category and row["category"] != category:
            continue
        haystack = " ".join(
            [
                row["name"],
                row["category"],
                row["doc_no"],
                row["scope"],
                row["keywords"],
                row["content"],
            ]
        )
        if not _keyword_hit(haystack, keyword):
            continue
        hits.append(
            {
                "id": row["id"],
                "name": row["name"],
                "category": row["category"],
                "doc_no": row["doc_no"],
                "effective": row["effective"],
                "scope": row["scope"],
                "excerpt": _law_excerpt(row["content"], str(keyword or "")),
            }
        )
        if len(hits) >= limit:
            break
    return hits


async def _law_categories(conn: Any) -> list[str]:
    rows = await fetch_all(
        conn, "SELECT DISTINCT category FROM laws WHERE status='active' ORDER BY category"
    )
    return [row["category"] for row in rows]


async def _law_total(conn: Any) -> int:
    rows = await fetch_all(conn, "SELECT COUNT(*) AS total FROM laws WHERE status='active'")
    return int(rows[0]["total"]) if rows else 0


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


MAX_QUESTIONS_PER_CARD = 5
MAX_OPTIONS_PER_QUESTION = 5


def normalize_questions(args: dict[str, Any]) -> list[dict[str, Any]]:
    """把模型给的 questions 规整成前端能直接渲染的结构（超限直接截断）。"""
    raw = args.get("questions")
    if not isinstance(raw, list):
        return []
    questions: list[dict[str, Any]] = []
    for index, item in enumerate(raw[:MAX_QUESTIONS_PER_CARD]):
        if not isinstance(item, dict):
            continue
        text = str(item.get("question") or "").strip()
        if not text:
            continue
        options: list[dict[str, str]] = []
        for option in (item.get("options") or [])[:MAX_OPTIONS_PER_QUESTION]:
            if isinstance(option, dict):
                label = str(option.get("label") or "").strip()[:24]
                value = str(option.get("value") or label).strip()[:120]
            else:
                label = str(option).strip()[:24]
                value = label
            if label:
                options.append({"label": label, "value": value})
        if len(options) < 2:
            continue
        questions.append(
            {
                "id": str(item.get("id") or f"q{index + 1}")[:20],
                "question": text[:80],
                "why": str(item.get("why") or "").strip()[:60],
                "options": options,
                "multiSelect": bool(item.get("multiSelect")),
                "allowCustom": item.get("allowCustom") is not False,
                "customHint": str(item.get("customHint") or "其他情况，请补充…")[:40],
            }
        )
    return questions


async def run_tool(name: str, args: dict[str, Any], ctx: dict) -> dict:
    conn = ctx["conn"]

    if name == "read_guide":
        guide = await guides.read_guide(conn, str(args.get("id") or ""))
        if not guide:
            return {
                "ok": False,
                "payload": {
                    "error": "没有这篇指导文档",
                    "available": guides.catalog_ids(),
                },
            }
        return {"ok": True, "summary": f"已读取《{guide['name']}》", "payload": guide}

    if name == "search_cases":
        keyword = str(args.get("keyword") or "").strip()
        category = str(args.get("category") or "").strip()
        limit = min(8, max(1, int(args.get("limit") or 5)))
        hits = await _search_cases(conn, keyword, category, limit)
        return {"ok": True, "summary": f"找到 {len(hits)} 条案例", "payload": {"cases": hits}}

    if name == "search_laws":
        keyword = str(args.get("keyword") or "").strip()
        category = str(args.get("category") or "").strip()
        limit = min(8, max(1, int(args.get("limit") or 5)))
        if await _law_total(conn) == 0:
            return {
                "ok": True,
                "summary": "法律库暂无条目",
                "payload": {
                    "laws": [],
                    "categories": [],
                    "note": "法律库尚未收录内容，需向用户说明以最新文件为准。",
                },
            }
        hits = await _search_laws(conn, keyword, category, limit)
        return {
            "ok": True,
            "summary": f"找到 {len(hits)} 部法规",
            "payload": {"laws": hits, "categories": await _law_categories(conn)},
        }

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

    if name == "ask_user":
        if ctx.get("questions_asked"):
            return {
                "ok": False,
                "payload": {
                    "error": "本轮已经向用户提过问题了，请直接用现有信息作答，"
                    "把缺失的信息写成明确的假设。"
                },
            }
        questions = normalize_questions(args)
        if not questions:
            return {
                "ok": False,
                "payload": {
                    "error": "questions 为空或格式不对：每题需要 question 和至少 2 个 options。"
                },
            }
        ctx["questions_asked"] = questions
        return {
            "ok": True,
            "summary": f"已向用户提出 {len(questions)} 个问题",
            "payload": {"status": "awaiting_user", "questions": questions},
        }

    if name == "finish_task":
        return {"ok": True, "summary": str(args.get("summary") or ""), "payload": {"ok": True}}

    return {"ok": False, "payload": {"error": f"未知工具：{name}"}}

