"""小工具：时间、ID、JSON 解析。全项目共用，无业务含义。"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any


def now_iso() -> str:
    """UTC ISO-8601，毫秒精度，与前端 payload 里的时间格式一致。"""
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def new_id() -> str:
    return str(uuid.uuid4())


def json_load(value: Any, default: Any = None) -> Any:
    """MySQL JSON 列经 text() 查询后可能是 str / bytes / 已解析对象，统一容错。"""
    if value is None:
        return default
    if isinstance(value, (dict, list)):
        return value
    if isinstance(value, (bytes, bytearray)):
        value = value.decode("utf-8", "ignore")
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def json_dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
