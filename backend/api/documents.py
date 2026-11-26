"""文档接口：列表（按会话分组）/ 下载 / 预览。"""

from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse

from backend.core.db import db, fetch_one
from backend.core.errors import fail
from backend.core.security import current_user
from backend.core.util import json_load
from backend.render.preview import preview_html
from backend.services import documents as doc_service

router = APIRouter(prefix="/api/v1", tags=["documents"])


async def _owned(request: Request) -> tuple[dict, dict]:
    user = await current_user(request)
    doc_id = request.path_params["doc_id"]
    async with db.connect() as conn:
        record = await doc_service.find_for_user(conn, user["id"], doc_id)
    if not record:
        fail(404, "NOT_FOUND", "文档不存在")
    return user, record


@router.get("/documents")
async def list_documents(request: Request) -> dict:
    user = await current_user(request)
    conversation_id = request.query_params.get("conversation_id")
    async with db.connect() as conn:
        items = await doc_service.list_for_user(conn, user["id"], conversation_id)
        titles: dict[str, str] = {}
        for item in items:
            cid = item["conversationId"]
            if cid in titles:
                continue
            row = await fetch_one(
                conn,
                "SELECT payload FROM chat_conversations WHERE user_id=:uid AND id=:cid",
                {"uid": user["id"], "cid": cid},
            )
            title = "已删除的对话"
            if row:
                title = json_load(row["payload"], {}).get("title") or "未命名对话"
            titles[cid] = title
    groups: dict[str, dict] = {}
    for item in items:
        cid = item["conversationId"]
        group = groups.setdefault(cid, {"id": cid, "title": titles.get(cid, "已删除的对话"), "count": 0, "latestAt": item["createdAt"]})
        group["count"] += 1
        if item["createdAt"] > group["latestAt"]:
            group["latestAt"] = item["createdAt"]
    return {
        "documents": items,
        "conversations": sorted(groups.values(), key=lambda g: g["latestAt"], reverse=True),
    }


@router.get("/documents/{doc_id}")
async def download_document(request: Request):
    _, record = await _owned(request)
    path = doc_service.file_path(record["id"], record["ext"])
    if not path.is_file():
        fail(404, "NOT_FOUND", "文件已丢失")
    return FileResponse(
        path,
        media_type=record["mime"],
        filename=record["filename"],
        headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/documents/{doc_id}/preview")
async def preview_document(request: Request):
    _, record = await _owned(request)
    path = doc_service.file_path(record["id"], record["ext"])
    if not path.is_file():
        fail(404, "NOT_FOUND", "文件已丢失")
    if record["ext"] == "pdf":
        return FileResponse(
            path,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f"inline; filename*=UTF-8''{quote(record['filename'])}",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "frame-ancestors 'self'",
            },
        )
    body = preview_html(path, record["ext"])
    html = (
        "<!doctype html><html><head><meta charset='utf-8'>"
        "<style>body{font-family:system-ui,'Microsoft YaHei',sans-serif;padding:20px;line-height:1.8}"
        "table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px}</style>"
        f"</head><body>{body}</body></html>"
    )
    return HTMLResponse(html)

