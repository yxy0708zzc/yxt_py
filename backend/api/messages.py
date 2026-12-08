"""消息中心接口：列表 / 标记已读 / 发信（可带附件）/ 消息附件下载。"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import FileResponse

from backend.core.db import db, execute, fetch_all
from backend.core.errors import fail
from backend.core.security import current_user, validate_origin
from backend.core.util import json_load
from backend.services import accounts
from backend.services import documents as doc_service

router = APIRouter(tags=["messages"])

# 发信附件：只收录能预览或能直接打开的常见格式
MESSAGE_FILE_EXTS = {
    "pdf", "docx", "xlsx", "csv", "txt", "md", "json", "png", "jpg", "jpeg", "webp",
}
MAX_MESSAGE_FILE_BYTES = 10 * 1024 * 1024
MAX_MESSAGE_FILES = 5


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
    """人工发信：按部门群发站内消息，可附最多 5 个附件。"""
    validate_origin(request)
    user = await current_user(request)
    raw_ids = body.get("attachmentIds") or []
    if not isinstance(raw_ids, list):
        fail(400, "INVALID_ATTACHMENT", "附件参数不正确")
    attachment_ids = [str(item) for item in raw_ids if str(item).strip()][:MAX_MESSAGE_FILES]
    async with db.connect() as conn:
        files: list[dict] = []
        for doc_id in attachment_ids:
            record = await doc_service.find_for_user(conn, user["id"], doc_id)
            if not record:
                fail(400, "INVALID_ATTACHMENT", "附件不存在或不属于当前账号")
            files.append(
                {
                    "id": record["id"],
                    "filename": record["filename"],
                    "ext": record["ext"],
                    "size": record["size"],
                }
            )
        return await accounts.bulk_send(
            conn,
            sender_id=user["id"],
            unit_names=[str(item) for item in (body.get("deptNames") or [])],
            subject=str(body.get("subject") or ""),
            body=str(body.get("body") or ""),
            dry_run=False,
            attachments=files,
        )


@router.post("/api/local-auth/messages/attachments")
async def upload_message_attachment(request: Request, file: UploadFile = File(...)) -> dict:
    """发信前先传附件：落到 chat_documents（不算 AI 文档），返回附件编号。"""
    validate_origin(request)
    user = await current_user(request)
    name = (file.filename or "附件").replace("\\", "/").split("/")[-1][:180] or "附件"
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in MESSAGE_FILE_EXTS:
        fail(415, "UNSUPPORTED_FILE", f"不支持的文件类型：{ext or '未知'}")
    content = await file.read()
    if not content:
        fail(400, "EMPTY_FILE", "文件内容为空")
    if len(content) > MAX_MESSAGE_FILE_BYTES:
        fail(413, "FILE_TOO_LARGE", "单个附件不能超过 10 MB")
    async with db.connect() as conn:
        record = await doc_service.save(
            conn,
            user_id=user["id"],
            conversation_id=doc_service.MESSAGE_UPLOAD_SCOPE,
            filename=name,
            mime=file.content_type or "application/octet-stream",
            content=content,
            ext=ext,
        )
        await conn.commit()
    return {
        "attachment_id": record["id"],
        "filename": record["filename"],
        "ext": record["ext"],
        "size": record["size"],
    }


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
        # message_id 可以是收件箱里的消息 id，也可以是「已发送」聚合的 batch_id
        rows = await fetch_all(
            conn,
            "SELECT user_id,sender_id,attachments FROM messages WHERE id=:id OR batch_id=:id",
            {"id": message_id},
        )
        visible = [
            row
            for row in rows
            if row["user_id"] == user["id"] or row["sender_id"] == user["id"]
        ]
        if not visible:
            fail(404, "NOT_FOUND", "消息不存在")
        row = visible[0]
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

