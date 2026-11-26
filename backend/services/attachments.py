"""对话附件：用户上传的资料文件。

与"生成的文档"（services/documents.py）分开：这里是输入，那边是产出。
- 存盘：data/attachments/{id}{.ext}
- 登记：chat_attachments（状态 ready → 发送后 bound）
- 文本抽取：docx / xlsx / txt / md / csv 抽成纯文本，供模型阅读；其他类型只给文件名。

限制（与 Node 版一致）：单会话最多 10 个、合计 25 MiB。
"""

from __future__ import annotations

from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.util import new_id, now_iso

MAX_FILES_PER_CONVERSATION = 10
MAX_CONVERSATION_BYTES = 25 * 1024 * 1024
MAX_FILE_BYTES = 10 * 1024 * 1024
ALLOWED_EXT = {
    "pdf", "docx", "doc", "xlsx", "xls", "csv", "txt", "md", "json", "png", "jpg", "jpeg", "webp",
}
MAX_TEXT_CHARS = 4000


def attachments_dir() -> Path:
    path = settings.data_path / "attachments"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _ext_of(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""


def _view(row: dict) -> dict:
    return {
        "attachment_id": row["id"],
        "filename": row["filename"],
        "mime": row["mime"],
        "size": int(row["size"]),
        "status": row["status"],
        "conversation_id": row["conversation_id"],
        "session_id": row["session_id"],
    }


async def list_for_conversation(
    conn: AsyncConnection, user_id: str, conversation_id: str
) -> list[dict]:
    rows = await fetch_all(
        conn,
        "SELECT * FROM chat_attachments WHERE user_id=:uid AND conversation_id=:cid "
        "AND status='ready' ORDER BY created_at",
        {"uid": user_id, "cid": conversation_id},
    )
    return [_view(row) for row in rows]


async def upload(
    conn: AsyncConnection,
    *,
    user_id: str,
    conversation_id: str,
    session_id: str,
    filename: str,
    mime: str,
    content: bytes,
) -> dict:
    name = (
        filename.replace("\ufeff", "")
        .replace("\u200b", "")
        .strip()
        .replace("\\", "/")
        .split("/")[-1][:180]
        or "附件"
    )
    ext = _ext_of(name)
    if ext not in ALLOWED_EXT:
        fail(415, "UNSUPPORTED_FILE", f"不支持的文件类型：{ext or '未知'}")
    if not content:
        fail(400, "EMPTY_FILE", "文件内容为空")
    if len(content) > MAX_FILE_BYTES:
        fail(413, "FILE_TOO_LARGE", "单个附件不能超过 10 MB")

    existing = await list_for_conversation(conn, user_id, conversation_id)
    if len(existing) + 1 > MAX_FILES_PER_CONVERSATION:
        fail(400, "TOO_MANY_ATTACHMENTS", "每个会话最多上传 10 个附件")
    if sum(item["size"] for item in existing) + len(content) > MAX_CONVERSATION_BYTES:
        fail(413, "SESSION_ATTACHMENTS_TOO_LARGE", "当前会话附件总量不能超过 25 MB")

    attachment_id = new_id()
    (attachments_dir() / f"{attachment_id}.{ext}").write_bytes(content)
    await execute(
        conn,
        "INSERT INTO chat_attachments(id,user_id,conversation_id,session_id,filename,mime,size,ext,"
        "status,created_at) VALUES(:id,:uid,:cid,:sid,:name,:mime,:size,:ext,'ready',:now)",
        {
            "id": attachment_id,
            "uid": user_id,
            "cid": conversation_id,
            "sid": session_id,
            "name": name,
            "mime": mime or "application/octet-stream",
            "size": len(content),
            "ext": ext,
            "now": now_iso(),
        },
    )
    return {
        "attachment_id": attachment_id,
        "filename": name,
        "mime": mime,
        "size": len(content),
        "status": "ready",
        "conversation_id": conversation_id,
        "session_id": session_id,
    }


async def find(conn: AsyncConnection, user_id: str, attachment_id: str) -> dict | None:
    return await fetch_one(
        conn,
        "SELECT * FROM chat_attachments WHERE id=:id AND user_id=:uid",
        {"id": attachment_id, "uid": user_id},
    )


async def delete(conn: AsyncConnection, user_id: str, attachment_id: str) -> None:
    row = await find(conn, user_id, attachment_id)
    if not row:
        fail(404, "ATTACHMENT_NOT_FOUND", "附件不存在")
    if row["status"] != "ready":
        fail(409, "ATTACHMENT_ALREADY_BOUND", "附件已发送，不能删除")
    await execute(
        conn, "DELETE FROM chat_attachments WHERE id=:id AND user_id=:uid",
        {"id": attachment_id, "uid": user_id},
    )
    (attachments_dir() / f"{row['id']}.{row['ext']}").unlink(missing_ok=True)


async def bind(
    conn: AsyncConnection, user_id: str, attachment_ids: list[str], message_id: str
) -> list[dict]:
    """把附件挂到某条消息上；返回可用于回显的元数据。"""
    result: list[dict] = []
    for attachment_id in attachment_ids:
        row = await find(conn, user_id, attachment_id)
        if not row or row["status"] != "ready":
            fail(400, "INVALID_ATTACHMENT", "附件不存在或已使用")
        await execute(
            conn,
            "UPDATE chat_attachments SET status='bound',message_id=:mid WHERE id=:id",
            {"mid": message_id, "id": attachment_id},
        )
        result.append(
            {
                "attachment_id": row["id"],
                "filename": row["filename"],
                "mime_type": row["mime"],
                "size": int(row["size"]),
                "user_message_id": message_id,
            }
        )
    return result


def extract_text(row: dict) -> str:
    """抽取可读文本供模型参考；不支持的类型返回空串。"""
    path = attachments_dir() / f"{row['id']}.{row['ext']}"
    if not path.is_file():
        return ""
    ext = row["ext"]
    try:
        if ext in ("txt", "md", "csv", "json"):
            return path.read_text("utf-8", "ignore")[:MAX_TEXT_CHARS]
        if ext == "docx":
            from docx import Document

            document = Document(str(path))
            text = "\n".join(p.text for p in document.paragraphs if p.text.strip())
            return text[:MAX_TEXT_CHARS]
        if ext == "xlsx":
            from openpyxl import load_workbook

            import io as _io

            workbook = load_workbook(_io.BytesIO(path.read_bytes()), read_only=True, data_only=True)
            lines: list[str] = []
            for sheet in workbook.worksheets:
                for row in sheet.iter_rows(values_only=True):
                    lines.append("\t".join("" if cell is None else str(cell) for cell in row))
                    if sum(len(item) for item in lines) > MAX_TEXT_CHARS:
                        break
            workbook.close()
            return "\n".join(lines)[:MAX_TEXT_CHARS]
    except Exception:  # noqa: BLE001 - 抽取失败不影响上传与对话
        return ""
    return ""
