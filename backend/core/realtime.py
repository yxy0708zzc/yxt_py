"""SSE 输出：帧格式与前端 api/chat.ts 的解析逻辑逐字兼容。

帧：`data: {json}\n\n`；心跳：注释帧（`: ping\n\n`）。
"""

from __future__ import annotations

import json
from typing import Any


def frame(payload: dict[str, Any]) -> bytes:
    return f"data: {json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}\n\n".encode()


def heartbeat() -> bytes:
    return b": ping\n\n"


def progress(message: str) -> dict:
    return {"type": "progress", "stage": "tool", "message": message}


SSE_HEADERS = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
}

