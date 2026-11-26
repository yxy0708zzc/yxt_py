"""Provider 契约：所有模型接入都实现同一个异步生成器。

逐个 yield 的类型：
- `str`                     正文增量
- `{"type":"progress", "message": str}`  进度文案
- `{"type":"tool", name,label,status,summary}`  工具开始/结束
- `{"type":"document", "document": {...}}`      生成好的文档

调用方（api/chat.py）负责拼正文、4000 字上限、逐片审核、取消。
"""

from __future__ import annotations

from typing import Any, AsyncIterator, Callable, Protocol


class Provider(Protocol):
    name: str

    def generate(
        self,
        *,
        question: str,
        mode: str,
        location: str | None,
        context: list[dict],
        digest: str,
        user_label: str,
        tools: list[dict],
        run_tool: Callable[[str, dict], Any],
        signal: Any,
    ) -> AsyncIterator[Any]: ...


MAX_OUTPUT_CHARS = 4000
MAX_TOOL_STEPS = 6

