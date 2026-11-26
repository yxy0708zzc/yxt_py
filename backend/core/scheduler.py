"""生成槽：限制同时在跑的对话数，并给排队的人一个可读的错误。

规则（与 Node 版一致）：
- 并发槽默认 5，排队上限 15，排队超时 20s，生成超时 300s；
- 同一用户同一时刻只能有一条生成；
- 取消时必须归还槽位（finally）。

注意：只能用单 worker 部署，多 worker 会让上限翻倍。
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import AsyncIterator

from backend.core.config import settings
from backend.core.errors import fail


class Scheduler:
    def __init__(
        self,
        concurrency: int = 0,
        queue_limit: int = 0,
        queue_timeout_ms: int = 0,
    ) -> None:
        self._semaphore = asyncio.Semaphore(concurrency or settings.yxt_chat_concurrency)
        self._queue_limit = queue_limit or settings.yxt_chat_queue_limit
        self._queue_timeout = (queue_timeout_ms or settings.yxt_queue_timeout_ms) / 1000
        self._waiting = 0
        self._owners: set[str] = set()

    @asynccontextmanager
    async def slot(self, user_id: str) -> AsyncIterator[None]:
        if user_id in self._owners:
            fail(429, "SAME_OWNER_BUSY", "上一条回答还没结束，请稍候")
        if self._waiting >= self._queue_limit:
            fail(429, "QUEUE_FULL", "当前使用人数较多，请稍后再试")
        self._owners.add(user_id)
        self._waiting += 1
        try:
            await asyncio.wait_for(self._semaphore.acquire(), timeout=self._queue_timeout)
        except TimeoutError:
            self._owners.discard(user_id)
            fail(429, "QUEUE_TIMEOUT", "排到您之前已经超时，请稍后重试")
        else:
            self._waiting -= 1
        try:
            yield
        finally:
            self._semaphore.release()
            self._owners.discard(user_id)

    @property
    def stats(self) -> dict:
        return {"running": settings.yxt_chat_concurrency - self._semaphore._value, "waiting": self._waiting}


scheduler = Scheduler()

