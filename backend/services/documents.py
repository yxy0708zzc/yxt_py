"""文档归档：把 render 产出的字节流落盘并登记。

只做记录与取用（不负责排版，排版在 render/）：
- `save`：写 data/documents/{id}.{ext} + 插 chat_documents
- `list_for_user`：按用户列出，支持按会话过滤
- `find_for_user`：按 id + 归属校验（跨用户一律当不存在）
- `find_any`：仅供"消息附件"这类已自行校验归属的调用方使用
"""

from __future__ import annotations

from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import execute, fetch_all, fetch_one
from backend.core.util import new_id, now_iso

# 发信时上传的附件先落在 chat_documents，但不算「AI 生成的文档」，
# 用这个伪会话 id 区分，并在「我的文档」列表里排除。
MESSAGE_UPLOAD_SCOPE = "message-upload"


async def save(
    conn: AsyncConnection,
    *,
    user_id: str,
    conversation_id: str,
    filename: str,
    mime: str,
    content: bytes,
    ext: str,
) -> dict:
    doc_id = new_id()
    directory = settings.documents_path
    directory.mkdir(parents=True, exist_ok=True)
    (directory / f"{doc_id}.{ext}").write_bytes(content)
    stamp = now_iso()
    await execute(
        conn,
        "INSERT INTO chat_documents(id,user_id,conversation_id,filename,mime,size,ext,created_at) "
        "VALUES(:id,:uid,:cid,:name,:mime,:size,:ext,:now)",
        {
            "id": doc_id,
            "uid": user_id,
            "cid": conversation_id,
            "name": filename,
            "mime": mime,
            "size": len(content),
            "ext": ext,
            "now": stamp,
        },
    )
    return {
        "id": doc_id,
        "conversationId": conversation_id,
        "filename": filename,
        "mime": mime,
        "size": len(content),
        "ext": ext,
        "createdAt": stamp,
    }


async def list_for_user(
    conn: AsyncConnection, user_id: str, conversation_id: str | None = None
) -> list[dict]:
    if conversation_id:
        rows = await fetch_all(
            conn,
            "SELECT * FROM chat_documents WHERE user_id=:uid AND conversation_id=:cid "
            "ORDER BY created_at",
            {"uid": user_id, "cid": conversation_id},
        )
    else:
        rows = await fetch_all(
            conn,
            "SELECT * FROM chat_documents WHERE user_id=:uid AND conversation_id<>:scope "
            "ORDER BY created_at DESC LIMIT 200",
            {"uid": user_id, "scope": MESSAGE_UPLOAD_SCOPE},
        )
    return [_view(row) for row in rows]


def _view(row: dict) -> dict:
    return {
        "id": row["id"],
        "conversationId": row["conversation_id"],
        "filename": row["filename"],
        "mime": row["mime"],
        "size": int(row["size"]),
        "ext": row["ext"],
        "createdAt": row["created_at"],
    }


async def find_for_user(
    conn: AsyncConnection, user_id: str, doc_id: str
) -> dict | None:
    row = await fetch_one(
        conn,
        "SELECT * FROM chat_documents WHERE id=:id AND user_id=:uid",
        {"id": doc_id, "uid": user_id},
    )
    return _view(row) if row else None


async def find_any(conn: AsyncConnection, doc_id: str) -> dict | None:
    row = await fetch_one(conn, "SELECT * FROM chat_documents WHERE id=:id", {"id": doc_id})
    return _view(row) if row else None


def file_path(doc_id: str, ext: str) -> Path:
    return settings.documents_path / f"{doc_id}.{ext}"
