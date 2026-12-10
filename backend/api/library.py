"""资料库浏览（工作区「资料库」模块 + 聊天引用跳转的落点）。

三个库都已入库，这里只做**按人看的原文浏览**，检索口径与 AI 工具保持一致：
- 案例：`local_cases`（`status='approved'`），字段在 `payload` JSON 里；
- 法规：`laws`（`status='active'`），正文按空行分段；
- 指导文档：`guides`（`enabled=1`），正文单篇 ≤4000 字。

约定：
- 全部需要登录（内部资料，不对访客开放），不做额外权限位；
- 列表只回必要字段，正文走单独详情接口，避免一次拉回整库；
- 搜索用 `LIKE`（多词 AND），与 `ai/tools._keyword_hit` 的"全部命中"语义一致。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from backend.ai import guides
from backend.core.db import db, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import current_user
from backend.core.util import json_load

router = APIRouter(prefix="/api/local-auth/library", tags=["library"])

LIST_LIMIT = 100


def _words(keyword: str) -> list[str]:
    return [word for word in str(keyword or "").split() if word]


def _match_all(text: str, words: list[str]) -> bool:
    return all(word in text for word in words)


def _case_summary(payload: dict[str, Any]) -> str:
    for key in ("benefit", "summary_background", "body"):
        value = str(payload.get(key) or "").strip()
        if value:
            cleaned = " ".join(value.replace("#", " ").replace("*", " ").split())
            return cleaned[:120] + ("…" if len(cleaned) > 120 else "")
    return ""


@router.get("/counts")
async def counts(request: Request) -> dict:
    """三个分区的条目数，用于顶部分区标签。"""
    await current_user(request)
    async with db.connect() as conn:
        cases = await fetch_one(conn, "SELECT COUNT(*) AS c FROM local_cases WHERE status='approved'")
        laws = await fetch_one(conn, "SELECT COUNT(*) AS c FROM laws WHERE status='active'")
        docs = await fetch_one(conn, "SELECT COUNT(*) AS c FROM guides WHERE enabled=1")
    return {
        "cases": int(cases["c"]) if cases else 0,
        "laws": int(laws["c"]) if laws else 0,
        "guides": int(docs["c"]) if docs else 0,
    }


@router.get("/cases")
async def list_cases(request: Request, q: str = "", category: str = "") -> dict:
    await current_user(request)
    words = _words(q)
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT id,payload,updated_at FROM local_cases WHERE status='approved' "
            "ORDER BY updated_at DESC LIMIT :limit",
            {"limit": LIST_LIMIT},
        )
    items: list[dict[str, Any]] = []
    for row in rows:
        payload = json_load(row["payload"], {}) or {}
        if category and str(payload.get("category") or "") != category:
            continue
        haystack = " ".join(
            str(payload.get(key) or "")
            for key in ("title", "category", "province", "city", "benefit", "body")
        )
        if words and not _match_all(haystack, words):
            continue
        items.append(
            {
                "id": row["id"],
                "title": str(payload.get("title") or "未命名案例"),
                "category": str(payload.get("category") or "未分类"),
                "region": " · ".join(
                    part
                    for part in (
                        str(payload.get("province") or ""),
                        str(payload.get("city") or ""),
                        str(payload.get("district") or ""),
                    )
                    if part
                ),
                "summary": _case_summary(payload),
                "updatedAt": row["updated_at"],
            }
        )
    return {"cases": items}


@router.get("/cases/{case_id}")
async def get_case(request: Request, case_id: str) -> dict:
    await current_user(request)
    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT id,payload,source,status,created_at,updated_at FROM local_cases "
            "WHERE id=:id AND status='approved'",
            {"id": case_id},
        )
    if not row:
        fail(404, "CASE_NOT_FOUND", "没有这条案例，可能已下线")
    payload = json_load(row["payload"], {}) or {}
    payload["id"] = row["id"]
    payload["status"] = row["status"]
    payload["source"] = row.get("source") or ""
    payload["created_at"] = row["created_at"]
    payload["updated_at"] = row["updated_at"]
    return {"case": payload}


@router.get("/laws")
async def list_laws(request: Request, q: str = "", category: str = "") -> dict:
    await current_user(request)
    words = _words(q)
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT id,name,category,doc_no,effective,scope,keywords,content,updated_at "
            "FROM laws WHERE status='active' ORDER BY category, updated_at DESC LIMIT :limit",
            {"limit": LIST_LIMIT},
        )
    items: list[dict[str, Any]] = []
    for row in rows:
        if category and row["category"] != category:
            continue
        haystack = " ".join(
            str(row.get(key) or "")
            for key in ("name", "category", "doc_no", "scope", "keywords", "content")
        )
        if words and not _match_all(haystack, words):
            continue
        excerpt = next(
            (part.strip() for part in str(row["content"] or "").split("\n\n") if part.strip()),
            "",
        )
        items.append(
            {
                "id": row["id"],
                "name": row["name"],
                "category": row["category"],
                "docNo": row.get("doc_no") or "",
                "effective": row.get("effective") or "",
                "scope": row.get("scope") or "",
                "excerpt": excerpt[:120] + ("…" if len(excerpt) > 120 else ""),
                "updatedAt": row["updated_at"],
            }
        )
    return {"laws": items}


@router.get("/laws/{law_id}")
async def get_law(request: Request, law_id: str) -> dict:
    await current_user(request)
    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT id,name,category,doc_no,effective,scope,keywords,content,updated_at "
            "FROM laws WHERE id=:id AND status='active'",
            {"id": law_id},
        )
    if not row:
        fail(404, "LAW_NOT_FOUND", "没有这部法规，可能已下线")
    paragraphs = [part.strip() for part in str(row["content"] or "").split("\n\n") if part.strip()]
    return {
        "law": {
            "id": row["id"],
            "name": row["name"],
            "category": row["category"],
            "docNo": row.get("doc_no") or "",
            "effective": row.get("effective") or "",
            "scope": row.get("scope") or "",
            "keywords": row.get("keywords") or "",
            "paragraphs": paragraphs,
            "updatedAt": row["updated_at"],
        }
    }


@router.get("/guides")
async def list_guides(request: Request, q: str = "") -> dict:
    await current_user(request)
    words = _words(q)
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT id,name,category,applies_when,keywords,content,updated_at FROM guides "
            "WHERE enabled=1 ORDER BY category, id",
        )
    items: list[dict[str, Any]] = []
    for row in rows:
        keywords = row.get("keywords") or []
        if isinstance(keywords, str):
            keywords = [item for item in keywords.strip("[]").replace('"', "").split(",") if item]
        haystack = " ".join(
            [
                str(row["name"]),
                str(row.get("category") or ""),
                str(row.get("applies_when") or ""),
                " ".join(str(item) for item in keywords),
                str(row.get("content") or ""),
            ]
        )
        if words and not _match_all(haystack, words):
            continue
        items.append(
            {
                "id": row["id"],
                "name": row["name"],
                "category": row.get("category") or "通用",
                "when": row.get("applies_when") or "",
                "keywords": [str(item) for item in keywords],
                "length": len(str(row.get("content") or "")),
                "updatedAt": row["updated_at"],
            }
        )
    return {"guides": items}


@router.get("/guides/{guide_id}")
async def get_guide(request: Request, guide_id: str) -> dict:
    await current_user(request)
    async with db.connect() as conn:
        guide = await guides.read_guide(conn, guide_id)
    if not guide:
        fail(404, "GUIDE_NOT_FOUND", "没有这篇指导文档，可能已下线")
    return {"guide": guide}
