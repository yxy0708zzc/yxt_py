"""OpenAI 兼容客户端（唯一出网入口）。

支持任何实现 `/chat/completions` 的服务：DeepSeek、Kimi、Qwen、GLM、vLLM、Ollama…
只需在 `.env` 里换 base_url / api_key / model。

流式要点：
- 只转发 `delta.content`，忽略 `reasoning_content`（推理模型会先输出思考）；
- 按 index 累积 `delta.tool_calls`，流结束后一次性执行；
- 工具循环最多 MAX_TOOL_STEPS 步，模型可反复「调工具 → 看结果 → 继续」。
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator, Awaitable, Callable

import httpx

from backend.ai.base import MAX_TOOL_STEPS
from backend.ai.prompt import build_messages
from backend.core.config import settings
from backend.core.errors import ApiError

RunTool = Callable[[str, dict], Awaitable[dict]]


def tool_refs(name: str, payload: Any) -> list[str]:
    """把工具结果里的 id 转成可引用的 ref（`case:xxx` / `law:xxx` / `guide:xxx`）。

    只给 AI 能看到的条目，供提示词要求模型照拄、也供后端剔除编造的标记。
    """
    if not isinstance(payload, dict):
        return []
    if name == "read_guide":
        guide_id = str(payload.get("id") or "").strip()
        return [f"guide:{guide_id}"] if guide_id else []
    if name == "search_cases":
        return [
            f"case:{item['id']}"
            for item in payload.get("cases") or []
            if isinstance(item, dict) and item.get("id")
        ]
    if name == "search_laws":
        return [
            f"law:{item['id']}"
            for item in payload.get("laws") or []
            if isinstance(item, dict) and item.get("id")
        ]
    return []


class AIClient:
    name = "openai-compatible"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        max_tokens: int | None = None,
        timeout_ms: int | None = None,
        temperature: float | None = None,
    ) -> None:
        self.base_url = (base_url or settings.yxt_ai_base_url).rstrip("/")
        self.api_key = api_key if api_key is not None else settings.yxt_ai_api_key
        self.model = model or settings.yxt_ai_model
        self.max_tokens = max_tokens or settings.yxt_ai_max_tokens
        self.timeout = (timeout_ms or settings.yxt_ai_timeout_ms) / 1000
        self.temperature = (
            temperature if temperature is not None else settings.yxt_ai_temperature
        )

    def ensure_configured(self) -> None:
        if not self.api_key:
            raise ApiError(503, "PROVIDER_NOT_CONFIGURED", "未配置模型接口（YXT_AI_API_KEY）")

    async def _post(self, body: dict, signal: Any) -> httpx.Response:
        timeout = httpx.Timeout(self.timeout, connect=15.0)
        client = httpx.AsyncClient(timeout=timeout)
        try:
            request = client.build_request(
                "POST",
                f"{self.base_url}/chat/completions",
                json=body,
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream",
                },
            )
            response = await client.send(request, stream=True)
        except httpx.HTTPError as error:
            await client.aclose()
            raise ApiError(502, "AI_UNREACHABLE", f"无法连接模型服务：{error}") from error
        if response.status_code >= 400:
            detail = (await response.aread()).decode("utf-8", "ignore")[:200]
            await client.aclose()
            code = 503 if response.status_code in (401, 403) else 502
            raise ApiError(code, "AI_UPSTREAM_ERROR", f"模型服务返回 {response.status_code}：{detail}")
        return response

    async def generate(
        self,
        *,
        question: str,
        mode: str,
        location: str | None,
        context: list[dict],
        digest: str,
        user_label: str,
        attachments: list[dict] | None,
        tools: list[dict],
        run_tool: RunTool,
        signal: Any,
        profile: dict | None = None,
        prior: list[dict] | None = None,
        stats: dict | None = None,
        plugin_text: str = "",
    ) -> AsyncIterator[Any]:
        self.ensure_configured()
        messages = build_messages(
            question=question,
            mode=mode,
            location=location,
            context=context,
            digest=digest,
            user_label=user_label,
            attachments=attachments,
            profile=profile,
            prior_attachments=prior,
            stats=stats,
            plugin_text=plugin_text,
        )
        emitted = 0
        use_tools = bool(tools)

        for step in range(MAX_TOOL_STEPS if use_tools else 1):
            if step > 0:
                yield {"type": "progress", "message": "正在整理回答…"}

            body = {
                "model": self.model,
                "stream": True,
                "stream_options": {"include_usage": True},
                "max_tokens": self.max_tokens,
                "temperature": self.temperature,
                "messages": messages,
            }
            if use_tools:
                body["tools"] = tools
                body["tool_choice"] = "auto"

            response = await self._post(body, signal)
            calls: dict[int, dict] = {}
            content = ""
            try:
                async for line in response.aiter_lines():
                    if signal is not None and getattr(signal, "is_set", None) and signal.is_set():
                        return
                    if not line or not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        chunk = json.loads(payload)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        raise ApiError(502, "AI_UPSTREAM_ERROR", "模型服务返回错误")
                    usage = chunk.get("usage")
                    if isinstance(usage, dict):
                        yield {
                            "type": "usage",
                            "prompt_tokens": int(usage.get("prompt_tokens") or 0),
                            "completion_tokens": int(usage.get("completion_tokens") or 0),
                            "total_tokens": int(usage.get("total_tokens") or 0),
                        }
                    delta = (chunk.get("choices") or [{}])[0].get("delta") or {}
                    piece = delta.get("content")
                    if isinstance(piece, str) and piece:
                        content += piece
                        emitted += len(piece)
                        yield piece
                    for item in delta.get("tool_calls") or []:
                        index = item.get("index", 0)
                        slot = calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                        if item.get("id"):
                            slot["id"] = item["id"]
                        function = item.get("function") or {}
                        if function.get("name"):
                            slot["name"] += function["name"]
                        if function.get("arguments"):
                            slot["arguments"] += function["arguments"]
            finally:
                await response.aclose()

            ready = [call for call in calls.values() if call["name"]]
            if not use_tools or not ready:
                return

            messages.append(
                {
                    "role": "assistant",
                    "content": content or None,
                    "tool_calls": [
                        {
                            "id": call["id"] or f"call_{step}_{index}",
                            "type": "function",
                            "function": {
                                "name": call["name"],
                                "arguments": call["arguments"] or "{}",
                            },
                        }
                        for index, call in enumerate(ready)
                    ],
                }
            )

            finished = False
            for index, call in enumerate(ready):
                call_id = call["id"] or f"call_{step}_{index}"
                try:
                    args = json.loads(call["arguments"] or "{}")
                except ValueError:
                    args = None
                if not isinstance(args, dict):
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call_id,
                            "content": json.dumps(
                                {
                                    "ok": False,
                                    "error": "参数不是合法 JSON（可能过长被截断）。"
                                    "请精简内容后重新调用：减少分节数量、每段控制在 100 字以内。",
                                },
                                ensure_ascii=False,
                            ),
                        }
                    )
                    continue
                yield {"type": "tool", "name": call["name"], "status": "start", "args": args}
                try:
                    outcome = await run_tool(call["name"], args)
                except ApiError as error:
                    outcome = {"ok": False, "payload": {"error": error.message}}
                except Exception as error:  # noqa: BLE001 - 工具异常不能中断整条流
                    outcome = {"ok": False, "payload": {"error": str(error)}}
                yield {
                    "type": "tool",
                    "name": call["name"],
                    "status": "done",
                    "summary": str(outcome.get("summary") or ""),
                    "refs": tool_refs(call["name"], outcome.get("payload")),
                }
                if outcome.get("document"):
                    yield {"type": "document", "document": outcome["document"]}
                if call["name"] == "ask_user":
                    # 问题已交给前端渲染，本轮到此结束，避免模型自问自答
                    return
                if call["name"] == "finish_task":
                    finished = True
                    summary = str(args.get("summary") or "").strip()
                    if summary and not content.strip():
                        yield summary
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": json.dumps(outcome.get("payload") or {"ok": True}, ensure_ascii=False),
                    }
                )
            if finished:
                return

    async def complete(
        self,
        messages: list[dict],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> str:
        """非流式补全：用于上下文压缩、会话起名这类短任务。"""
        self.ensure_configured()
        body = {
            "model": self.model,
            "stream": False,
            "max_tokens": max_tokens or self.max_tokens,
            "temperature": temperature if temperature is not None else self.temperature,
            "messages": messages,
        }
        timeout = httpx.Timeout(self.timeout, connect=15.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            try:
                response = await client.post(
                    f"{self.base_url}/chat/completions",
                    json=body,
                    headers={
                        "Authorization": f"Bearer {self.api_key}",
                        "Content-Type": "application/json",
                    },
                )
            except httpx.HTTPError as error:
                raise ApiError(502, "AI_UNREACHABLE", f"无法连接模型服务：{error}") from error
        if response.status_code >= 400:
            detail = response.text[:200]
            code = 503 if response.status_code in (401, 403) else 502
            raise ApiError(code, "AI_UPSTREAM_ERROR", f"模型服务返回 {response.status_code}：{detail}")
        payload = response.json()
        choices = payload.get("choices") or []
        if not choices:
            return ""
        message = choices[0].get("message") or {}
        return str(message.get("content") or "").strip()


def create_client() -> AIClient:
    return AIClient()

