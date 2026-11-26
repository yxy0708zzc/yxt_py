"""对话接口：SSE 流式生成（核心链路）。

流程：鉴权 → 参数与幂等校验 → 取上下文与摘要 → 排队拿槽 → 调模型 → 逐帧回写 → 落库。

帧格式（与前端 api/chat.ts 逐字兼容）：
    {"type":"progress","message":""}
    {"type":"delta","delta":""}
    {"type":"tool","name":"","label":"","status":"start|done","summary":""}
    {"type":"document","document":{...}}
    {"type":"done"} / {"type":"error","code":"","message":""}
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, AsyncIterator

from fastapi import APIRouter, Body, File, Form, Request, UploadFile
from fastapi.responses import StreamingResponse

from backend.ai import tools as ai_tools
from backend.ai.base import MAX_OUTPUT_CHARS
from backend.ai.client import AIClient
from backend.ai.prompt import user_label_of
from backend.core.config import settings
from backend.core.db import db
from backend.core.errors import ApiError, fail
from backend.core.realtime import SSE_HEADERS, frame
from backend.core.scheduler import scheduler
from backend.core.security import current_user, validate_origin
from backend.core.util import json_load, now_iso
from backend.services import attachments as attachment_service
from backend.services import conversations

logger = logging.getLogger("yxt.chat")
router = APIRouter(prefix="/api/v1", tags=["chat"])

IDENT = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
MODES = ("对话交流", "深度分析", "方案定制", "知识问答")


def _validate(body: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key in ("request_id", "conversation_id", "session_id", "user_message_id", "assistant_message_id"):
        value = body.get(key)
        if not isinstance(value, str) or not IDENT.match(value):
            fail(400, "INVALID_IDENTIFIER", "请求或消息编号错误")
        result[key] = value
    if result["user_message_id"] == result["assistant_message_id"]:
        fail(400, "INVALID_IDENTIFIER", "两条消息不能使用相同编号")
    question = body.get("question")
    if not isinstance(question, str) or not question.strip() or len(question) > 12000:
        fail(400, "INVALID_QUESTION", "请输入有效问题，最多12000字符")
    result["question"] = question.strip()
    mode = body.get("mode")
    if mode not in MODES:
        fail(400, "INVALID_MODE", "对话模式不正确")
    result["mode"] = mode
    location = body.get("location")
    result["location"] = str(location)[:300] if isinstance(location, str) else None
    raw_ids = body.get("attachment_ids") or []
    if not isinstance(raw_ids, list) or len(raw_ids) > attachment_service.MAX_FILES_PER_CONVERSATION:
        fail(400, "INVALID_ATTACHMENT", "附件数量不正确")
    ids = [str(item) for item in raw_ids if IDENT.match(str(item))]
    if len(ids) != len(raw_ids):
        fail(400, "INVALID_ATTACHMENT", "附件编号不正确")
    result["attachment_ids"] = ids
    return result


def _user_message(_input: dict, conversation_id: str, attachments: list[dict]) -> dict:
    stamp = now_iso()
    return {
        "id": _input["user_message_id"],
        "role": "user",
        "content": _input["question"],
        "status": "done",
        "createdAt": stamp,
        "updatedAt": stamp,
        "mode": _input["mode"],
        "attachmentIds": [item["attachment_id"] for item in attachments],
        "attachments": attachments,
    }


@router.post("/chat/stream")
async def chat_stream(request: Request, body: dict[str, Any] = Body(...)) -> StreamingResponse:
    validate_origin(request)
    user = await current_user(request)
    data = _validate(body)

    client = AIClient()
    client.ensure_configured()

    async def events() -> AsyncIterator[bytes]:
        output = ""
        documents: list[dict] = []
        tool_calls: list[dict] = []
        assistant_saved = False
        try:
            async with db.connect() as conn:
                previous = await conversations.message_exists(
                    conn, user["id"], data["assistant_message_id"]
                )
                if previous:
                    payload = json_load(previous["payload"], {}) or {}
                    if payload.get("content"):
                        yield frame({"type": "delta", "delta": payload["content"]})
                        yield frame({"type": "done"})
                        return

                conversation = {
                    "id": data["conversation_id"],
                    "sessionId": data["session_id"],
                    "title": data["question"][:20],
                    "mode": data["mode"],
                    "updatedAt": now_iso(),
                }
                await conversations.save_conversation(conn, user["id"], conversation)

                # 附件：先校验归属与可用性，随用户消息一起绑定
                bound: list[dict] = []
                excerpts: list[dict] = []
                if data["attachment_ids"]:
                    for attachment_id in data["attachment_ids"]:
                        row = await attachment_service.find(conn, user["id"], attachment_id)
                        if not row or row["status"] != "ready":
                            fail(400, "INVALID_ATTACHMENT", "附件不存在或已使用")
                        if row["conversation_id"] != data["conversation_id"]:
                            fail(400, "INVALID_ATTACHMENT", "附件不属于当前会话")
                    bound = await attachment_service.bind(
                        conn, user["id"], data["attachment_ids"], data["user_message_id"]
                    )
                    for record in bound:
                        row = await attachment_service.find(conn, user["id"], record["attachment_id"])
                        excerpts.append(
                            {
                                "filename": record["filename"],
                                "text": attachment_service.extract_text(row) if row else "",
                            }
                        )

                await conversations.save_message(
                    conn,
                    user["id"],
                    data["conversation_id"],
                    _user_message(data, data["conversation_id"], bound),
                )

                rows = await conversations.context_rows(
                    conn,
                    user["id"],
                    data["conversation_id"],
                    [data["user_message_id"], data["assistant_message_id"]],
                )
                digest = await conversations.read_digest(conn, user["id"], data["conversation_id"])
                planned = conversations.plan_context(rows, digest)
                if planned["digest"]:
                    await conversations.save_digest(
                        conn,
                        user["id"],
                        data["conversation_id"],
                        planned["digest"]["text"],
                        planned["digest"]["coveredUpto"],
                    )
                digest_text = (planned["digest"] or {}).get("text") or (digest or {}).get("text") or ""

                ctx = {
                    "user": user,
                    "conn": conn,
                    "conversation_id": data["conversation_id"],
                    "documents": 0,
                }

                yield frame({"type": "progress", "stage": "preparing", "message": "正在检查问题并准备回答…"})

                async def run_tool(name: str, args: dict) -> dict:
                    return await ai_tools.run_tool(name, args, ctx)

                async with scheduler.slot(user["id"]):
                    deadline = settings.yxt_generation_timeout_ms / 1000
                    stream = client.generate(
                        question=data["question"],
                        mode=data["mode"],
                        location=data.get("location"),
                        context=planned["context"],
                        digest=digest_text,
                        user_label=user_label_of(user),
                        attachments=excerpts,
                        tools=ai_tools.CHAT_TOOLS,
                        run_tool=run_tool,
                        signal=None,
                    )
                    async with asyncio.timeout(deadline):
                        async for chunk in stream:
                            if await request.is_disconnected():
                                raise ApiError(499, "CLIENT_CANCELLED", "已取消")
                            if isinstance(chunk, str):
                                output += chunk
                                yield frame({"type": "delta", "delta": chunk})
                                continue
                            if not isinstance(chunk, dict):
                                continue
                            kind = chunk.get("type")
                            if kind == "progress":
                                yield frame(
                                    {"type": "progress", "stage": "tool", "message": chunk.get("message", "")}
                                )
                            elif kind == "tool":
                                name = str(chunk.get("name") or "")
                                record = {
                                    "name": name,
                                    "label": ai_tools.TOOL_LABELS.get(name, name),
                                    "status": "done" if chunk.get("status") == "done" else "start",
                                }
                                if chunk.get("summary"):
                                    record["summary"] = str(chunk["summary"])
                                tool_calls.append(record)
                                yield frame({"type": "tool", **record})
                            elif kind == "document" and chunk.get("document"):
                                documents.append(chunk["document"])
                                yield frame({"type": "document", "document": chunk["document"]})

                stamp = now_iso()
                assistant = {
                    "id": data["assistant_message_id"],
                    "role": "assistant",
                    "content": output[:MAX_OUTPUT_CHARS],
                    "status": "done",
                    "createdAt": stamp,
                    "updatedAt": stamp,
                    "mode": data["mode"],
                    "documents": documents,
                    "tools": tool_calls,
                }
                await conversations.save_message(conn, user["id"], data["conversation_id"], assistant)
                await conversations.save_conversation(
                    conn, user["id"], {**conversation, "updatedAt": stamp}
                )
                assistant_saved = True
                yield frame({"type": "done"})
        except ApiError as error:
            if error.status == 499:
                return
            yield frame({"type": "error", "code": error.code, "message": error.message})
        except TimeoutError:
            yield frame(
                {"type": "error", "code": "GENERATION_TIMEOUT", "message": "生成超时，请稍后重试"}
            )
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - 任何异常都要给前端一个可读的 error 帧
            logger.exception("chat stream failed: %s", error)
            if not assistant_saved:
                yield frame(
                    {"type": "error", "code": "INTERNAL_ERROR", "message": "服务暂时不可用，请稍后重试。"}
                )

    return StreamingResponse(events(), headers=SSE_HEADERS)


@router.post("/chat/attachments", status_code=201)
async def upload_attachment(
    request: Request,
    file: UploadFile = File(...),
    conversation_id: str = Form(...),
    session_id: str = Form(...),
) -> dict:
    validate_origin(request)
    user = await current_user(request)
    content = await file.read()
    async with db.connect() as conn:
        return await attachment_service.upload(
            conn,
            user_id=user["id"],
            conversation_id=conversation_id[:100],
            session_id=session_id[:64],
            filename=file.filename or "附件",
            mime=file.content_type or "application/octet-stream",
            content=content,
        )


@router.get("/chat/attachments")
async def list_attachments(request: Request) -> dict:
    user = await current_user(request)
    conversation_id = request.query_params.get("conversation_id") or ""
    if not conversation_id:
        return {"attachments": []}
    async with db.connect() as conn:
        return {
            "attachments": await attachment_service.list_for_conversation(
                conn, user["id"], conversation_id
            )
        }


@router.delete("/chat/attachments/{attachment_id}")
async def delete_attachment(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    attachment_id = request.path_params["attachment_id"]
    async with db.connect() as conn:
        await attachment_service.delete(conn, user["id"], attachment_id)
    return {"attachment_id": attachment_id, "deleted": True}


@router.get("/usage/me")
async def usage_me(request: Request) -> dict:
    user = await current_user(request)
    from backend.core.db import fetch_one

    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT COUNT(*) AS conversations FROM chat_conversations WHERE user_id=:uid",
            {"uid": user["id"]},
        )
    return {"userId": user["id"], "conversations": int(row["conversations"]) if row else 0}

