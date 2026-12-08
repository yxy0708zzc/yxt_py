"""会话持久化 + 上下文压缩。

两段职责（同一域，不拆文件）：

1. 持久化：chat_conversations / chat_messages 读写，payload 结构直接对应前端
   `types/chat.ts` 的 ChatConversation / ChatMessage；另提供整包快照的存取。
2. 上下文压缩：按 token 预算判断是否需要压缩；触发后由模型把中段压成
   一段话摘要（失败退回抽取式），摘要落 conversation_digests，下一轮生效。

上下文结构（固定）：
- 全局第一条消息（保留原始诉求，超长时头尾截断）；
- 摘要段（由 prompt 层以 system 注入）；
- 未压缩中段（仅在预算内时原样发送）；
- 最近 N 条原文。

注意：压缩只影响「喂给模型的上下文」，**原始消息永远保留在 chat_messages**。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.util import json_dump, json_load, now_iso

CONTEXT_CHAR_BUDGET = 9000  # 仅保留给旧调用方，当前按 token 预算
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
    # 合并已有 payload，避免每轮对话覆盖掉用户设置的标题/置顶/归档/项目
    existing = await fetch_one(
        conn,
        "SELECT payload FROM chat_conversations WHERE id=:id AND user_id=:uid",
        {"id": conv_id, "uid": user_id},
    )
    previous = json_load(existing["payload"], {}) if existing else {}
    if previous.get("title"):
        payload["title"] = previous["title"]
    merged = {**previous, **payload}
    await execute(
        conn,
        "INSERT INTO chat_conversations(id,user_id,payload,updated_at) "
        "VALUES(:id,:uid,:json,:now) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=VALUES(updated_at)",
        {
            "id": conv_id,
            "uid": user_id,
            "json": json_dump(merged),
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
    """按时间升序取历史（排除本轮正要写入的两条消息与已撤回消息）。"""
    rows = await fetch_all(
        conn,
        "SELECT id,payload,created_at FROM chat_messages "
        "WHERE user_id=:uid AND conversation_id=:cid AND deleted_at='' ORDER BY created_at",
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
        result.append({"id": row["id"], "role": payload["role"], "content": str(content)})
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


def estimate_tokens(text: str) -> int:
    """粗略 token 估算：中文按 1.1 token/字，其它按 3.5 字符/token。

    只用于「是否触发压缩」的预算判断，误差 ±20% 可接受；
    真实用量以上游返回的 usage.prompt_tokens 为准，会写回会话记录。
    """
    value = str(text or "")
    if not value:
        return 0
    cjk = sum(1 for char in value if "\u4e00" <= char <= "\u9fff")
    other = len(value) - cjk
    return int(cjk * 1.1 + other / 3.5) + 1


def merge_digest(previous: str, messages: list[dict]) -> str:
    """抽取式摘要（模型压缩失败时的兜底）。"""
    lines = []
    for message in messages:
        if message["role"] == "user":
            lines.append(f"- 用户提出：{_flatten(message['content'], _USER_LINE_CHARS)}")
        else:
            lines.append(f"- 助手回应：{_flatten(message['content'], _ASSISTANT_LINE_CHARS)}")
    merged = "\n".join(part for part in [str(previous or "").strip(), "\n".join(lines)] if part)
    limit = max(200, settings.yxt_context_digest_chars)
    if len(merged) <= limit:
        return merged
    kept = merged[-limit:]
    cut = kept.find("\n")
    body = kept[cut + 1 :] if cut >= 0 else kept
    return "（更早的要点已省略）\n" + body


def _dedupe(rows: list[dict]) -> list[dict]:
    seen: set[str] = set()
    result: list[dict] = []
    for row in rows:
        if row["id"] in seen:
            continue
        seen.add(row["id"])
        result.append(row)
    return result


def plan_context(
    rows: list[dict],
    digest: dict | None,
    *,
    extra_tokens: int = 0,
    budget_tokens: int | None = None,
    keep_recent: int | None = None,
) -> dict:
    """按 token 预算规划本轮上下文。

    结构固定为：**全局第一条 + 已压缩摘要（由 prompt 层注入）+ 未压缩中段 + 最近 N 条**。
    超过「预算 × 压缩比例」时，把中段交给模型压缩（`compress` 字段），本轮先按
    第一条 + 最近 N 条发出去；压缩在回答结束后异步完成，下一轮生效。

    返回：
        {"context": [...], "compress": {"rows": [...], "coveredUpto": id} | None,
         "estimatedTokens": int}
    """
    keep = max(1, keep_recent or settings.yxt_context_keep_recent)
    budget = max(2000, budget_tokens or settings.yxt_context_budget_tokens)
    trigger = max(1000, int(budget * max(0.1, settings.yxt_context_compress_ratio)))
    digest_text = str((digest or {}).get("text") or "")
    covered = str((digest or {}).get("coveredUpto") or "")

    if not rows:
        return {"context": [], "compress": None, "estimatedTokens": extra_tokens}

    first = rows[0]
    start = 1
    if covered:
        index = next((i for i, row in enumerate(rows) if row["id"] == covered), -1)
        if index >= 0:
            start = max(1, index + 1)
    tail_start = max(start, len(rows) - keep)
    middle = rows[start:tail_start]
    recent = rows[tail_start:]

    head = dict(first)
    head_text = str(head.get("content") or "")
    limit = max(200, settings.yxt_context_first_chars)
    if len(head_text) > limit:
        keep_head = int(limit * 0.6)
        keep_tail = limit - keep_head
        head["content"] = f"{head_text[:keep_head]}\n…（中间省略）…\n{head_text[-keep_tail:]}"

    estimated = (
        estimate_tokens(digest_text)
        + estimate_tokens(str(head.get("content") or ""))
        + sum(estimate_tokens(str(row.get("content") or "")) for row in middle)
        + sum(estimate_tokens(str(row.get("content") or "")) for row in recent)
        + max(0, extra_tokens)
    )

    if estimated > trigger and middle:
        return {
            "context": _dedupe([head, *recent]),
            "compress": {"rows": middle, "coveredUpto": middle[-1]["id"]},
            "estimatedTokens": estimated,
        }

    return {
        "context": _dedupe([head, *middle, *recent]),
        "compress": None,
        "estimatedTokens": estimated,
    }


# ---------------------------------------------------------------- 4. 服务端会话列表（跨设备）


async def list_visible(conn: AsyncConnection, user_id: str) -> dict[str, Any]:
    """返回该用户未删除的会话与项目，供前端直接渲染。

    消息按会话分组建回 payload，前端拿到的结构与本地历史版本一致。
    """
    conv_rows = await fetch_all(
        conn,
        "SELECT id,payload,updated_at FROM chat_conversations "
        "WHERE user_id=:uid AND deleted_at='' ORDER BY updated_at DESC LIMIT 200",
        {"uid": user_id},
    )
    if not conv_rows:
        return {"conversations": [], "projects": await list_projects(conn, user_id)}

    ids = [row["id"] for row in conv_rows]
    marks = ",".join(f":c{i}" for i in range(len(ids)))
    params: dict[str, Any] = {f"c{i}": value for i, value in enumerate(ids)}
    params["uid"] = user_id
    msg_rows = await fetch_all(
        conn,
        f"SELECT conversation_id,payload,created_at FROM chat_messages "
        f"WHERE user_id=:uid AND deleted_at='' AND conversation_id IN ({marks}) ORDER BY created_at",
        params,
    )
    grouped: dict[str, list[dict]] = {}
    for row in msg_rows:
        grouped.setdefault(row["conversation_id"], []).append(json_load(row["payload"], {}) or {})

    conversations: list[dict] = []
    for row in conv_rows:
        payload = json_load(row["payload"], {}) or {}
        payload.setdefault("id", row["id"])
        payload["messages"] = grouped.get(row["id"], [])
        payload.setdefault("updatedAt", row["updated_at"])
        conversations.append(payload)
    return {"conversations": conversations, "projects": await list_projects(conn, user_id)}


async def update_meta(
    conn: AsyncConnection, user_id: str, conversation_id: str, patch: dict[str, Any]
) -> dict | None:
    """局部更新会话元数据（标题、置顶、归档、项目、模式），返回更新后的 payload。"""
    row = await fetch_one(
        conn,
        "SELECT payload FROM chat_conversations WHERE id=:id AND user_id=:uid AND deleted_at=''",
        {"id": conversation_id, "uid": user_id},
    )
    if not row:
        return None
    payload = json_load(row["payload"], {}) or {}
    allowed = ("title", "pinned", "archived", "projectId", "mode")
    for key in allowed:
        if key in patch:
            payload[key] = patch[key]
    if "title" in patch:
        # 用户手动改名后，模型自动起名不再覆盖
        payload["titleSource"] = "user"
    stamp = now_iso()
    payload["updatedAt"] = stamp
    await execute(
        conn,
        "UPDATE chat_conversations SET payload=:json, updated_at=:now WHERE id=:id AND user_id=:uid",
        {"json": json_dump(payload), "now": stamp, "id": conversation_id, "uid": user_id},
    )
    return payload


async def auto_title_target(
    conn: AsyncConnection, user_id: str, conversation_id: str
) -> dict | None:
    """判断能否自动起名：用户已手动改名则返回 None。"""
    row = await fetch_one(
        conn,
        "SELECT payload FROM chat_conversations WHERE id=:id AND user_id=:uid AND deleted_at=''",
        {"id": conversation_id, "uid": user_id},
    )
    if not row:
        return None
    payload = json_load(row["payload"], {}) or {}
    if payload.get("titleSource") == "user":
        return None
    return payload


async def save_auto_title(
    conn: AsyncConnection, user_id: str, conversation_id: str, title: str
) -> str | None:
    payload = await auto_title_target(conn, user_id, conversation_id)
    if payload is None:
        return None
    value = str(title or "").strip().strip("《》\"'“”").replace("\n", "")[:60]
    if not value:
        return None
    payload["title"] = value
    payload["titleSource"] = "auto"
    payload["updatedAt"] = now_iso()
    await execute(
        conn,
        "UPDATE chat_conversations SET payload=:json WHERE id=:id AND user_id=:uid",
        {"json": json_dump(payload), "id": conversation_id, "uid": user_id},
    )
    return value


async def first_exchange(
    conn: AsyncConnection, user_id: str, conversation_id: str
) -> tuple[str, str]:
    """取该会话的第一条用户消息与第一条助手回答（起名用）。"""
    rows = await fetch_all(
        conn,
        "SELECT payload FROM chat_messages WHERE user_id=:uid AND conversation_id=:cid "
        "AND deleted_at='' ORDER BY created_at LIMIT 4",
        {"uid": user_id, "cid": conversation_id},
    )
    question = ""
    answer = ""
    for row in rows:
        payload = json_load(row["payload"], {}) or {}
        content = str(payload.get("content") or "")
        if not question and payload.get("role") == "user":
            question = content
        elif question and not answer and payload.get("role") == "assistant":
            answer = content
        if question and answer:
            break
    return question, answer


async def soft_delete(conn: AsyncConnection, user_id: str, conversation_id: str) -> bool:
    """软删除：界面不再显示、不再参与上下文，数据保留在库里。"""
    row = await fetch_one(
        conn,
        "SELECT id FROM chat_conversations WHERE id=:id AND user_id=:uid AND deleted_at=''",
        {"id": conversation_id, "uid": user_id},
    )
    if not row:
        return False
    stamp = now_iso()
    await execute(
        conn,
        "UPDATE chat_conversations SET deleted_at=:now WHERE id=:id AND user_id=:uid",
        {"now": stamp, "id": conversation_id, "uid": user_id},
    )
    await execute(
        conn,
        "UPDATE chat_messages SET deleted_at=:now WHERE user_id=:uid AND conversation_id=:cid "
        "AND deleted_at=''",
        {"now": stamp, "uid": user_id, "cid": conversation_id},
    )
    await execute(
        conn,
        "DELETE FROM conversation_digests WHERE user_id=:uid AND conversation_id=:cid",
        {"uid": user_id, "cid": conversation_id},
    )
    return True


async def soft_delete_message(conn: AsyncConnection, user_id: str, message_id: str) -> str | None:
    """撤回单条消息（软删除），返回它所属的会话 id。"""
    row = await fetch_one(
        conn,
        "SELECT conversation_id FROM chat_messages WHERE id=:id AND user_id=:uid AND deleted_at=''",
        {"id": message_id, "uid": user_id},
    )
    if not row:
        return None
    await execute(
        conn,
        "UPDATE chat_messages SET deleted_at=:now WHERE id=:id AND user_id=:uid",
        {"now": now_iso(), "id": message_id, "uid": user_id},
    )
    return row["conversation_id"]


# ---------------------------------------------------------------- 5. 项目（文件夹）


async def list_projects(conn: AsyncConnection, user_id: str) -> list[dict]:
    rows = await fetch_all(
        conn,
        "SELECT id,payload,updated_at FROM chat_projects "
        "WHERE user_id=:uid AND deleted_at='' ORDER BY updated_at DESC LIMIT 200",
        {"uid": user_id},
    )
    projects: list[dict] = []
    for row in rows:
        payload = json_load(row["payload"], {}) or {}
        payload.setdefault("id", row["id"])
        payload.setdefault("createdAt", row["updated_at"])
        projects.append(payload)
    return projects


async def save_project(conn: AsyncConnection, user_id: str, project: dict[str, Any]) -> dict:
    project_id = str(project.get("id") or "").strip()
    if not project_id:
        fail(400, "INVALID_PROJECT", "项目编号缺失")
    payload = {"id": project_id, "name": str(project.get("name") or "").strip()[:40]}
    if not payload["name"]:
        fail(400, "INVALID_PROJECT", "项目名称不能为空")
    payload["createdAt"] = project.get("createdAt") or now_iso()
    await execute(
        conn,
        "INSERT INTO chat_projects(id,user_id,payload,updated_at) VALUES(:id,:uid,:json,:now) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=VALUES(updated_at),"
        "deleted_at=''",
        {"id": project_id, "uid": user_id, "json": json_dump(payload), "now": now_iso()},
    )
    return payload


async def soft_delete_project(conn: AsyncConnection, user_id: str, project_id: str) -> bool:
    """软删除项目，并把该项目下的会话放回「未归类」。"""
    row = await fetch_one(
        conn,
        "SELECT id FROM chat_projects WHERE id=:id AND user_id=:uid AND deleted_at=''",
        {"id": project_id, "uid": user_id},
    )
    if not row:
        return False
    await execute(
        conn,
        "UPDATE chat_projects SET deleted_at=:now WHERE id=:id AND user_id=:uid",
        {"now": now_iso(), "id": project_id, "uid": user_id},
    )
    rows = await fetch_all(
        conn,
        "SELECT id,payload FROM chat_conversations WHERE user_id=:uid AND deleted_at='' "
        "AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.projectId'))=:pid",
        {"uid": user_id, "pid": project_id},
    )
    for item in rows:
        payload = json_load(item["payload"], {}) or {}
        payload["projectId"] = None
        await execute(
            conn,
            "UPDATE chat_conversations SET payload=:json WHERE id=:id AND user_id=:uid",
            {"json": json_dump(payload), "id": item["id"], "uid": user_id},
        )
    return True

