"""数据库层：异步连接池 + 极简查询助手。

设计取舍：
- 不用 ORM 模型，`backend/schema.sql` 是唯一 DDL 来源；
- 查询直接用 SQL（`text()`），结果统一转 dict，避免 ORM 对象泄漏到接口层；
- 事务以 `async with db.connect() as conn` 为边界，退出时自动提交/回滚。

注意：禁止在异步路径里使用同步驱动（会阻塞事件循环）。
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine

from backend.core.config import settings


class Database:
    def __init__(self, url: str, pool_size: int = 10) -> None:
        self.engine: AsyncEngine = create_async_engine(
            url,
            pool_pre_ping=True,
            pool_recycle=1800,
            pool_size=pool_size,
            max_overflow=pool_size,
        )

    @asynccontextmanager
    async def connect(self) -> AsyncIterator[AsyncConnection]:
        """一个事务边界：正常退出提交，异常退出回滚。"""
        async with self.engine.begin() as conn:
            yield conn

    async def dispose(self) -> None:
        await self.engine.dispose()

    async def init_schema(self, schema_path: Path) -> None:
        statements = _split_sql(schema_path.read_text("utf-8"))
        async with self.engine.begin() as conn:
            for statement in statements:
                await conn.execute(text(statement))


def _split_sql(sql: str) -> list[str]:
    """按分号切分建表语句，先剥掉 `--` 注释行（注释里可能出现中文标点）。"""
    body = "\n".join(
        line for line in sql.splitlines() if not line.strip().startswith("--")
    )
    return [chunk.strip() for chunk in body.split(";") if chunk.strip()]


db = Database(settings.yxt_db_url, settings.yxt_db_pool_size)


async def fetch_all(
    conn: AsyncConnection, sql: str, params: dict[str, Any] | None = None
) -> list[dict[str, Any]]:
    result = await conn.execute(text(sql), params or {})
    return [dict(row._mapping) for row in result]


async def fetch_one(
    conn: AsyncConnection, sql: str, params: dict[str, Any] | None = None
) -> dict[str, Any] | None:
    result = await conn.execute(text(sql), params or {})
    row = result.first()
    return dict(row._mapping) if row else None


async def execute(
    conn: AsyncConnection, sql: str, params: dict[str, Any] | None = None
) -> int:
    """执行写操作，返回自增主键（无则 0）或受影响行数。"""
    result = await conn.execute(text(sql), params or {})
    return int(result.lastrowid or result.rowcount or 0)

