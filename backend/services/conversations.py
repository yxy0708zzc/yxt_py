"""会话持久化 + 上下文压缩。

两段职责（同一域，不拆文件）：

1. 持久化：chat_conversations / chat_messages 读写，payload 结构直接对应前端
   `types/chat.ts` 的 ChatConversation / ChatMessage；另提供整包快照的存取。
2. 上下文压缩：对话变长时把最早的消息压成要点摘要（抽取式，不调用模型），
   摘要落 conversation_digests，下一轮直接复用，前端完全无感。

压缩规则（与 Node 版 context-manager 一致）：
- 字符预算 9000，保留最近 6 条原文，摘要上限 2400 字；
- 用户行取前 120 字、助手行取前 200 字，去掉 markdown/代码块符号；
- `covered_upto` 记录已压缩到的最后一条消息 id，避免重复压缩。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.db import execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.util import json_dump, json_load, now_iso

CONTEXT_CHAR_BUDGET = 9000
KEEP_RECENT_MESSAGES = 6
DIGEST_CHAR_LIMIT = 2400
_USER_LINE_CHARS = 120
_ASSISTANT_LINE_CHARS = 200

# ---------------------------------------------------------------- 1. 持久化


async def list_conversations(conn: AsyncConnection, user_id: str) -> list[dict]:
    convs = await fetch_all(
        conn,
        "SELECT id,payload,updated_at FROM chat_conversations WHERE user_id=:uid "
        "ORDER BY updated_at DESC LIMIT 200",
        {"uid": user_id},
    )
    if not convs:
        return []
    messages = await fetch_all(
        conn,
        "SELECT conversation_id,payload,created_at FROM chat_messages WHERE user_id=:uid "
        "ORDER BY created_at",
        {"uid": user_id},
    )
    grouped: dict[str, list[dict]] = {}
    for row in messages:
        grouped.setdefault(row["conversation_id"], []).append(json_load(row["payload"], {}))
    result = []
    for conv in convs:
        payload = json_load(conv["payload"], {}) or {}
        payload.setdefault("id", conv["id"])
        payload["messages"] = grouped.get(conv["id"], [])
        result.append(payload)
    return result


async def save_conversation(
    conn: AsyncConnection, user_id: str, conversation: dict[str, Any]
) -> None:
    conv_id = str(conversation.get("id") or "").strip()
    if not conv_id:
        fail(400, "INVALID_CONVERSATION", "会话编号缺失")
    payload = {key: value for key, value in conversation.items() if key != "messages"}
    await execute(
        conn,
        "INSERT INTO chat_conversations(id,user_id,payload,updated_at) "
        "VALUES(:id,:uid,:json,:now) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=VALUES(updated_at)",
        {
            "id": conv_id,
            "uid": user_id,
            "json": json_dump(payload),
            "now": str(conversation.get("updatedAt") or now_iso()),
        },
    )


async def save_message(
    conn: AsyncConnection, user_id: str, conversation_id: str, message: dict[str, Any]
) -> None:
    message_id = str(message.get("id") or "").strip()
    if not message_id:
        fail(400, "INVALID_MESSAGE", "消息编号缺失")
    payload = {key: value for key, value in message.items() if key != "id"}
    payload.setdefault("id", message_id)
    await execute(
        conn,
        "INSERT INTO chat_messages(id,user_id,conversation_id,payload,created_at) "
        "VALUES(:id,:uid,:cid,:json,:created) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload)",
        {
            "id": message_id,
            "uid": user_id,
            "cid": conversation_id,
            "json": json_dump(message),
            "created": str(message.get("createdAt") or now_iso()),
        },
    )


async def delete_conversation(conn: AsyncConnection, user_id: str, conversation_id: str) -> None:
    await execute(
        conn,
        "DELETE FROM chat_messages WHERE user_id=:uid AND conversation_id=:cid",
        {"uid": user_id, "cid": conversation_id},
    )
    await execute(
        conn,
        "DELETE FROM chat_conversations WHERE user_id=:uid AND id=:cid",
        {"uid": user_id, "cid": conversation_id},
    )
    await execute(
        conn,
        "DELETE FROM conversation_digests WHERE user_id=:uid AND conversation_id=:cid",
        {"uid": user_id, "cid": conversation_id},
    )


async def read_snapshot(conn: AsyncConnection, user_id: str) -> Any:
    row = await fetch_one(
        conn, "SELECT payload FROM chat_snapshots WHERE user_id=:uid", {"uid": user_id}
    )
    return json_load(row["payload"], None) if row else None


async def save_snapshot(conn: AsyncConnection, user_id: str, payload: Any) -> None:
    await execute(
        conn,
        "INSERT INTO chat_snapshots(user_id,payload,updated_at) VALUES(:uid,:json,:now) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=VALUES(updated_at)",
        {"uid": user_id, "json": json_dump(payload or {}), "now": now_iso()},
    )


async def message_exists(conn: AsyncConnection, user_id: str, message_id: str) -> dict | None:
    return await fetch_one(
        conn,
        "SELECT id,conversation_id,payload FROM chat_messages WHERE user_id=:uid AND id=:id",
        {"uid": user_id, "id": message_id},
    )


# ---------------------------------------------------------------- 2. 上下文压缩


async def context_rows(
    conn: AsyncConnection, user_id: str, conversation_id: str, exclude_ids: list[str]
) -> list[dict]:
    """按时间升序取历史（排除本轮正要写入的两条消息）。"""
    rows = await fetch_all(
        conn,
        "SELECT id,payload,created_at FROM chat_messages "
        "WHERE user_id=:uid AND conversation_id=:cid ORDER BY created_at",
        {"uid": user_id, "cid": conversation_id},
    )
    excluded = set(exclude_ids)
    result: list[dict] = []
    for row in rows:
        if row["id"] in excluded:
            continue
        payload = json_load(row["payload"], {}) or {}
        content = payload.get("content")
        if payload.get("role") not in ("user", "assistant") or not content:
            continue
        result.append({"id": row["id"], "role": payload["role"], "content": str(content)[:4000]})
    return result


async def read_digest(conn: AsyncConnection, user_id: str, conversation_id: str) -> dict | None:
    row = await fetch_one(
        conn,
        "SELECT digest,covered_upto FROM conversation_digests "
        "WHERE user_id=:uid AND conversation_id=:cid",
        {"uid": user_id, "cid": conversation_id},
    )
    if not row:
        return None
    return {"text": row["digest"] or "", "coveredUpto": row["covered_upto"] or ""}


async def save_digest(
    conn: AsyncConnection, user_id: str, conversation_id: str, text: str, covered_upto: str
) -> None:
    await execute(
        conn,
        "INSERT INTO conversation_digests(user_id,conversation_id,digest,covered_upto,updated_at) "
        "VALUES(:uid,:cid,:digest,:covered,:now) "
        "ON DUPLICATE KEY UPDATE digest=VALUES(digest),covered_upto=VALUES(covered_upto),"
        "updated_at=VALUES(updated_at)",
        {
            "uid": user_id,
            "cid": conversation_id,
            "digest": text,
            "covered": covered_upto,
            "now": now_iso(),
        },
    )


def _flatten(text: str, limit: int) -> str:
    import re

    value = re.sub(r"```[\s\S]*?```", "（代码块已省略）", str(text or ""))
    value = re.sub(r"[#>*`]", "", value)
    value = re.sub(r"\s+", " ", value).strip()
    return value if len(value) <= limit else value[:limit] + "…"


def merge_digest(previous: str, messages: list[dict]) -> str:
    lines = []
    for message in messages:
        if message["role"] == "user":
            lines.append(f"- 用户提出：{_flatten(message['content'], _USER_LINE_CHARS)}")
        else:
            lines.append(f"- 助手回应：{_flatten(message['content'], _ASSISTANT_LINE_CHARS)}")
    merged = "\n".join(part for part in [str(previous or "").strip(), "\n".join(lines)] if part)
    if len(merged) <= DIGEST_CHAR_LIMIT:
        return merged
    kept = merged[-DIGEST_CHAR_LIMIT:]
    cut = kept.find("\n")
    body = kept[cut + 1 :] if cut >= 0 else kept
    return "（更早的要点已省略）\n" + body


def plan_context(
    rows: list[dict],
    digest: dict | None,
    *,
    budget: int = CONTEXT_CHAR_BUDGET,
    keep_recent: int = KEEP_RECENT_MESSAGES,
) -> dict:
    """返回 {"context": [...], "digest": {...} | None}；digest 为 None 表示本轮无需更新。"""
    covered = (digest or {}).get("coveredUpto") or ""
    pending = rows
    if covered:
        index = next((i for i, row in enumerate(rows) if row["id"] == covered), -1)
        if index >= 0:
            pending = rows[index + 1 :]
    total = sum(len(row["content"]) for row in pending)
    if total <= budget or len(pending) <= keep_recent:
        return {"context": pending, "digest": None}
    cut = len(pending) - keep_recent
    older = pending[:cut]
    if not older:
        return {"context": pending, "digest": None}
    return {
        "context": pending[cut:],
        "digest": {
            "text": merge_digest((digest or {}).get("text") or "", older),
            "coveredUpto": older[-1]["id"],
            "compressed": len(older),
        },
    }

