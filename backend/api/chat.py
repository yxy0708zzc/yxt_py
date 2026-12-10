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
import time
from typing import Any, AsyncIterator

from fastapi import APIRouter, Body, File, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from backend.ai import prompt as prompt_build
from backend.ai import tools as ai_tools
from backend.ai.client import AIClient
from backend.ai.prompt import user_label_of
from backend.api import plugins
from backend.core.config import settings
from backend.core.db import db
from backend.core.errors import ApiError, fail
from backend.core.realtime import SSE_HEADERS, frame
from backend.core.scheduler import scheduler
from backend.core.security import current_user, validate_origin
from backend.core.util import json_load, now_iso
from backend.services import accounts, conversations
from backend.services import attachments as attachment_service

logger = logging.getLogger("yxt.chat")
router = APIRouter(prefix="/api/v1", tags=["chat"])

# 引用标记：[[case:id]] / [[law:id]] / [[guide:id]]，id 只允许常见安全字符
_CITATION = re.compile(r"\[\[(case|law|guide):([A-Za-z0-9_.:-]{1,64})\]\]")


def strip_unknown_citations(text: str, allowed: set[str]) -> str:
    """删掉模型编造（或已不在本轮工具结果里）的引用标记。

    只保留本轮工具真实返回过的 id；保留下来的标记继续交给前端渲染成可点链接。
    """
    if not text:
        return text

    def keep_or_drop(match: re.Match[str]) -> str:
        return match.group(0) if f"{match.group(1)}:{match.group(2)}" in allowed else ""

    return _CITATION.sub(keep_or_drop, text)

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
    # 用户对 ask_user 卡片的回答（只用于本次对话，不写回个人档案）
    answers: list[dict[str, Any]] = []
    for item in body.get("answers") or []:
        if not isinstance(item, dict):
            continue
        question_id = str(item.get("questionId") or "").strip()[:40]
        if not question_id:
            continue
        answers.append(
            {
                "questionId": question_id,
                "value": str(item.get("value") or "").strip()[:500],
                "kind": str(item.get("kind") or "option")[:20],
            }
        )
    result["answers"] = answers[:10]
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
        "answers": _input.get("answers") or [],
    }


# ---------------------------------------------------------------- 上下文压缩（异步）

_running_compressions: set[str] = set()
_COMPRESSION_MAX_IMAGES = 6
_COMPRESSION_TEXT_PER_FILE = 4000


async def _compression_attachments(
    conn, user_id: str, message_ids: list[str]
) -> list[dict]:
    """取被压缩区间里挂过的附件，供压缩模型一起总结。"""
    if not message_ids:
        return []
    rows = await attachment_service.list_by_message_ids(conn, user_id, message_ids)
    result: list[dict] = []
    images_left = _COMPRESSION_MAX_IMAGES
    for row in rows:
        text, images = await run_in_threadpool(_extract_for_compression, row, images_left)
        images_left -= len(images)
        if text or images:
            result.append({"filename": row["filename"], "text": text, "images": images})
    return result


def _extract_for_compression(row: dict, images_left: int) -> tuple[str, list[str]]:
    """压缩时的附件摘要：优先文字，无文字再取图（限制张数）。"""
    text = attachment_service.extract_text(row)[:_COMPRESSION_TEXT_PER_FILE]
    if text or images_left <= 0:
        return text, []
    return "", attachment_service.vision_images(row, has_text=False)[:images_left]


def schedule_compression(
    *, user_id: str, conversation_id: str, rows: list[dict], covered_upto: str
) -> None:
    """回答结束后再压缩：失败只记日志，不影响对话。"""
    key = f"{user_id}:{conversation_id}"
    if key in _running_compressions:
        return
    _running_compressions.add(key)
    task = asyncio.create_task(
        _compress_context(key, user_id, conversation_id, rows, covered_upto)
    )
    # 防止任务被垃圾回收带走
    _compression_tasks.add(task)
    task.add_done_callback(_compression_tasks.discard)


_compression_tasks: set[asyncio.Task] = set()


async def _compress_context(
    key: str, user_id: str, conversation_id: str, rows: list[dict], covered_upto: str
) -> None:
    try:
        limit = max(400, settings.yxt_context_digest_chars)
        async with db.connect() as conn:
            digest = await conversations.read_digest(conn, user_id, conversation_id)
            attachments = await _compression_attachments(
                conn, user_id, [row["id"] for row in rows]
            )
        text = ""
        try:
            client = AIClient()
            messages = prompt_build.compression_messages(
                previous=(digest or {}).get("text", ""),
                rows=rows,
                attachments=attachments,
                limit_chars=limit,
            )
            text = await client.complete(messages, max_tokens=8192, temperature=0.3)
        except Exception as error:  # noqa: BLE001 - 压缩失败退回抽取式
            logger.warning("context compression failed: %s", error)
        if not text.strip():
            text = conversations.merge_digest((digest or {}).get("text", ""), rows)
        text = text.strip()[:limit]
        async with db.connect() as conn:
            await conversations.save_digest(conn, user_id, conversation_id, text, covered_upto)
            await conn.commit()
    except Exception:  # noqa: BLE001
        logger.exception("context compression task crashed")
    finally:
        _running_compressions.discard(key)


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
        allowed_refs: set[str] = set()
        asked_questions: list[dict] = []
        asked_card: dict[str, Any] | None = None
        assistant_saved = False
        usage_stats: dict[str, int] = {}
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
                        text = attachment_service.extract_text(row) if row else ""
                        images = (
                            attachment_service.vision_images(row, has_text=bool(text)) if row else []
                        )
                        excerpts.append(
                            {
                                "filename": record["filename"],
                                "text": text,
                                "textChars": len(text),
                                # 达到单文件上限即为被截断：前端据此提示用户
                                "truncated": len(text) >= attachment_service.MAX_TEXT_CHARS,
                                # 图片 / 扫描件 PDF 没有文字层时，压缩后交给视觉模型
                                "images": images,
                                # 扫描件总页数：用于告诉用户“只分析了前 N 页”
                                "pagesTotal": attachment_service.pdf_total_pages(row)
                                if row and images and not text and row["ext"] == "pdf"
                                else 0,
                            }
                        )

                await conversations.save_message(
                    conn,
                    user["id"],
                    data["conversation_id"],
                    _user_message(data, data["conversation_id"], bound),
                )

                # 之前轮次上传过的附件：本轮没有重新上传也要能继续引用
                prior_attachments = await attachment_service.collect_prior(
                    conn,
                    user["id"],
                    data["conversation_id"],
                    exclude_ids=data["attachment_ids"],
                )

                rows = await conversations.context_rows(
                    conn,
                    user["id"],
                    data["conversation_id"],
                    [data["user_message_id"], data["assistant_message_id"]],
                )
                digest = await conversations.read_digest(conn, user["id"], data["conversation_id"])
                # 附件文本与摘要都会占上下文，先估算进去再决定是否压缩
                extra_tokens = sum(
                    conversations.estimate_tokens(str(item.get("text") or ""))
                    for item in [*excerpts, *prior_attachments]
                )
                planned = conversations.plan_context(rows, digest, extra_tokens=extra_tokens)
                digest_text = (digest or {}).get("text") or ""
                compress_job = planned.get("compress")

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
                    profile_data = await accounts.get_profile(conn, user["id"])
                    plugin_text = await plugins.enabled_fragments(conn, user["id"])
                    vision_stats: dict[str, Any] = {}
                    stream = client.generate(
                        question=data["question"],
                        mode=data["mode"],
                        location=data.get("location"),
                        context=planned["context"],
                        digest=digest_text,
                        user_label=user_label_of(user),
                        attachments=excerpts,
                        prior=prior_attachments,
                        tools=await ai_tools.build_chat_tools(conn),
                        run_tool=run_tool,
                        signal=None,
                        profile=profile_data,
                        stats=vision_stats,
                        plugin_text=plugin_text,
                    )
                    async with asyncio.timeout(deadline):
                        async for chunk in stream:
                            if await request.is_disconnected():
                                raise ApiError(499, "CLIENT_CANCELLED", "已取消")
                            if isinstance(chunk, str):
                                room = max(1000, settings.yxt_ai_max_output_chars) - len(output)
                                if room <= 0:
                                    continue
                                piece = chunk[:room]
                                output += piece
                                yield frame({"type": "delta", "delta": piece})
                                continue
                            if not isinstance(chunk, dict):
                                continue
                            kind = chunk.get("type")
                            if kind == "usage":
                                usage_stats["prompt"] = int(chunk.get("prompt_tokens") or 0)
                                usage_stats["completion"] = int(chunk.get("completion_tokens") or 0)
                                continue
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
                                refs = [str(item) for item in chunk.get("refs") or []]
                                if refs:
                                    record["refs"] = refs
                                    allowed_refs.update(refs)
                                if record["status"] == "done":
                                    # 收尾事件回填到同名的进行中调用上：
                                    # 持久化后同一次调用只留一条记录（历史里不再出现成对的“调用/结果”）
                                    target = next(
                                        (
                                            item
                                            for item in reversed(tool_calls)
                                            if item.get("name") == name
                                            and item.get("status") == "start"
                                        ),
                                        None,
                                    )
                                    if target is None:
                                        tool_calls.append(record)
                                    else:
                                        target["status"] = "done"
                                        if record.get("summary"):
                                            target["summary"] = record["summary"]
                                        if record.get("refs"):
                                            target["refs"] = record["refs"]
                                        record = target
                                else:
                                    tool_calls.append(record)
                                yield frame({"type": "tool", **record})
                                if name == "ask_user" and chunk.get("status") == "start":
                                    args = chunk.get("args") or {}
                                    asked_questions = ai_tools.normalize_questions(
                                        args if isinstance(args, dict) else {}
                                    )
                                    if asked_questions:
                                        intro = args.get("intro") if isinstance(args, dict) else ""
                                        asked_card = {
                                            "id": f"ask-{data['assistant_message_id']}",
                                            "intro": str(intro or "").strip()[:80],
                                            "questions": asked_questions,
                                        }
                                        yield frame({"type": "question", **asked_card})
                            elif kind == "document" and chunk.get("document"):
                                documents.append(chunk["document"])
                                yield frame({"type": "document", "document": chunk["document"]})

                stamp = now_iso()
                # 落库前剔掉编造的引用标记（流式阶段已经发出去的文本不动，刷新后即一致）
                output = strip_unknown_citations(output, allowed_refs)
                vision_out = (
                    {"vision": vision_stats}
                    if any(
                        vision_stats.get(key)
                        for key in ("imagesUsed", "imagesSkipped", "pdfPagesUsed")
                    )
                    else {}
                )
                truncated_files = [
                    {"filename": item.get("filename"), "chars": item.get("textChars", 0)}
                    for item in excerpts
                    if item.get("truncated")
                ]
                assistant = {
                    "id": data["assistant_message_id"],
                    "role": "assistant",
                    "content": output[: max(1000, settings.yxt_ai_max_output_chars)],
                    "status": "done",
                    "createdAt": stamp,
                    "updatedAt": stamp,
                    "mode": data["mode"],
                    "documents": documents,
                    "tools": tool_calls,
                    **vision_out,
                    **({"questions": asked_card} if asked_card else {}),
                }
                await conversations.save_message(conn, user["id"], data["conversation_id"], assistant)
                meta = {
                    **conversation,
                    "updatedAt": stamp,
                    "contextTokens": usage_stats.get("prompt", 0),
                    "contextEstimated": planned.get("estimatedTokens", 0),
                }
                if usage_stats.get("prompt"):
                    meta["lastPromptTokens"] = usage_stats["prompt"]
                await conversations.save_conversation(conn, user["id"], meta)
                assistant_saved = True
                yield frame(
                    {
                        "type": "done",
                        **vision_out,
                        **({"attachmentText": truncated_files} if truncated_files else {}),
                    }
                )
                # 压缩在回答结束后异步执行，不拖慢本轮；下一轮生效。
                if compress_job and not asked_card:
                    schedule_compression(
                        user_id=user["id"],
                        conversation_id=data["conversation_id"],
                        rows=compress_job["rows"],
                        covered_upto=compress_job["coveredUpto"],
                    )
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
            "SELECT COUNT(*) AS conversations FROM chat_conversations "
            "WHERE user_id=:uid AND deleted_at=''",
            {"uid": user["id"]},
        )
    return {"userId": user["id"], "conversations": int(row["conversations"]) if row else 0}


# ---------------------------------------------------------------- 会话历史（跨设备）
# 前端不再把对话存浏览器本地；这些接口是唯一的读写入口。
# 删除一律是软删除：界面上消失、不再参与上下文，库里的记录保留备查。

history_router = APIRouter(tags=["chat-history"])


@history_router.get("/api/local-auth/chat/conversations")
async def list_chat_history(request: Request) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        return await conversations.list_visible(conn, user["id"])


@history_router.patch("/api/local-auth/chat/conversations/{conversation_id}")
async def patch_chat_conversation(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    conversation_id = request.path_params["conversation_id"]
    patch = {
        key: body[key]
        for key in ("title", "pinned", "archived", "projectId", "mode")
        if key in body
    }
    if not patch:
        fail(400, "INVALID_PATCH", "没有可更新的字段")
    if "title" in patch:
        patch["title"] = str(patch["title"] or "").strip()[:60]
        if not patch["title"]:
            fail(400, "INVALID_TITLE", "标题不能为空")
    async with db.connect() as conn:
        payload = await conversations.update_meta(conn, user["id"], conversation_id, patch)
    if payload is None:
        fail(404, "CONVERSATION_NOT_FOUND", "会话不存在")
    return {"conversation": payload}


@history_router.post("/api/local-auth/chat/conversations/{conversation_id}/title")
async def generate_chat_title(request: Request) -> dict:
    """用首轮问答让模型起一个短标题（异步调用，失败不影响对话）。"""
    validate_origin(request)
    user = await current_user(request)
    conversation_id = request.path_params["conversation_id"]
    async with db.connect() as conn:
        if await conversations.auto_title_target(conn, user["id"], conversation_id) is None:
            return {"title": None, "skipped": True}
        question, answer = await conversations.first_exchange(
            conn, user["id"], conversation_id
        )
    if not question:
        return {"title": None, "skipped": True}
    try:
        client = AIClient()
        text = await client.complete(
            prompt_build.title_messages(question, answer), max_tokens=2048, temperature=0.2
        )
    except Exception as error:  # noqa: BLE001 - 起名失败保留原首句标题
        logger.warning("auto title failed: %s", error)
        return {"title": None, "skipped": False}
    if not str(text or "").strip():
        # 思考型模型可能把额度全用在 reasoning 上：退回首句截断
        text = " ".join(question.split())[:16]
    async with db.connect() as conn:
        title = await conversations.save_auto_title(conn, user["id"], conversation_id, text)
        await conn.commit()
    return {"title": title, "skipped": title is None}


@history_router.delete("/api/local-auth/chat/conversations/{conversation_id}")
async def delete_chat_conversation(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    conversation_id = request.path_params["conversation_id"]
    async with db.connect() as conn:
        removed = await conversations.soft_delete(conn, user["id"], conversation_id)
    if not removed:
        fail(404, "CONVERSATION_NOT_FOUND", "会话不存在")
    return {"conversation_id": conversation_id, "deleted": True}


@history_router.delete("/api/local-auth/chat/messages/{message_id}")
async def delete_chat_message(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    message_id = request.path_params["message_id"]
    async with db.connect() as conn:
        conversation_id = await conversations.soft_delete_message(conn, user["id"], message_id)
    if not conversation_id:
        fail(404, "MESSAGE_NOT_FOUND", "消息不存在")
    return {"message_id": message_id, "conversation_id": conversation_id, "deleted": True}


@history_router.post("/api/local-auth/chat/projects")
async def create_chat_project(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    project = {
        "id": str(body.get("id") or "").strip() or f"project-{int(time.time() * 1000)}",
        "name": str(body.get("name") or "").strip()[:40],
    }
    async with db.connect() as conn:
        saved = await conversations.save_project(conn, user["id"], project)
    return {"project": saved}


@history_router.patch("/api/local-auth/chat/projects/{project_id}")
async def rename_chat_project(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    project_id = request.path_params["project_id"]
    name = str(body.get("name") or "").strip()[:40]
    if not name:
        fail(400, "INVALID_PROJECT", "项目名称不能为空")
    async with db.connect() as conn:
        saved = await conversations.save_project(
            conn, user["id"], {"id": project_id, "name": name}
        )
    return {"project": saved}


@history_router.delete("/api/local-auth/chat/projects/{project_id}")
async def delete_chat_project(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    project_id = request.path_params["project_id"]
    async with db.connect() as conn:
        removed = await conversations.soft_delete_project(conn, user["id"], project_id)
    if not removed:
        fail(404, "PROJECT_NOT_FOUND", "项目不存在")
    return {"project_id": project_id, "deleted": True}
