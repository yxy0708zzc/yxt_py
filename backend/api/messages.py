"""消息中心接口：列表 / 标记已读 / 消息附件下载。"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

from backend.core.db import db, execute, fetch_one
from backend.core.errors import fail
from backend.core.security import current_user, validate_origin
from backend.core.util import json_load
from backend.services import accounts, documents as doc_service

router = APIRouter(tags=["messages"])


@router.get("/api/local-auth/messages")
async def list_messages(request: Request) -> dict:
    """box=inbox（默认，收到的）或 box=sent（我发出的）。"""
    user = await current_user(request)
    box = (request.query_params.get("box") or "inbox").strip()
    async with db.connect() as conn:
        if box == "sent":
            return {"box": "sent", "messages": await accounts.list_sent(conn, user["id"])}
        return {"box": "inbox", "messages": await accounts.list_messages(conn, user["id"])}


@router.post("/api/local-auth/messages/send")
async def send_message(request: Request, body: dict[str, Any]) -> dict:
    """人工发信：按部门群发站内消息。"""
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        return await accounts.bulk_send(
            conn,
            sender_id=user["id"],
            unit_names=[str(item) for item in (body.get("deptNames") or [])],
            subject=str(body.get("subject") or ""),
            body=str(body.get("body") or ""),
            dry_run=False,
        )


@router.post("/api/local-auth/messages/{message_id}/read")
async def read_message(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    message_id = request.path_params["message_id"]
    async with db.connect() as conn:
        await accounts.mark_read(conn, user["id"], message_id)
    return {"ok": True}


@router.post("/api/local-auth/messages/update")
async def update_messages(request: Request, body: dict[str, Any]) -> dict:
    """批量标记已读 / 删除。action = read | delete，ids 为空时直接返回。"""
    validate_origin(request)
    user = await current_user(request)
    action = str(body.get("action") or "")
    if action not in ("read", "delete"):
        fail(400, "INVALID_ACTION", "不支持的操作")
    ids = [str(item) for item in (body.get("ids") or []) if str(item).strip()]
    if not ids:
        return {"ok": True, "affected": 0}
    marks = ",".join(f":m{i}" for i in range(len(ids)))
    params: dict[str, Any] = {f"m{i}": value for i, value in enumerate(ids)}
    params["u"] = user["id"]
    async with db.connect() as conn:
        if action == "read":
            await execute(
                conn,
                f"UPDATE messages SET is_read=1 WHERE user_id=:u AND id IN ({marks})",
                params,
            )
        else:
            await execute(
                conn, f"DELETE FROM messages WHERE user_id=:u AND id IN ({marks})", params
            )
    return {"ok": True, "affected": len(ids)}


@router.get("/api/v1/messages/{message_id}/attachments/{doc_id}")
async def download_attachment(request: Request):
    user = await current_user(request)
    message_id = request.path_params["message_id"]
    doc_id = request.path_params["doc_id"]
    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT user_id,attachments FROM messages WHERE id=:id",
            {"id": message_id},
        )
        if not row or row["user_id"] != user["id"]:
            fail(404, "NOT_FOUND", "消息不存在")
        allowed = any(
            item.get("id") == doc_id
            for item in (json_load(row.get("attachments"), []) or [])
        )
        if not allowed:
            fail(403, "FORBIDDEN", "该附件不属于当前消息")
        record = await doc_service.find_any(conn, doc_id)
    if not record:
        fail(404, "NOT_FOUND", "附件已失效")
    path = doc_service.file_path(record["id"], record["ext"])
    if not path.is_file():
        fail(404, "NOT_FOUND", "附件已失效")
    preview = request.query_params.get("preview") == "1"
    disposition = "inline" if preview else "attachment"
    return FileResponse(
        path,
        media_type=record["mime"],
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(record['filename'])}",
            "X-Content-Type-Options": "nosniff",
        },
    )

