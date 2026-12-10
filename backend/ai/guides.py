"""指导文档库：给模型的"说明书书架"，数据存在 MySQL（与案例、法规同库）。

表结构见 `backend/schema.sql` 的 `guides`：

    id / name / category / applies_when / keywords(JSON) / content / enabled / updated_at

设计取舍：
- DB 是唯一运行时来源：改一篇文档 = `UPDATE guides ...`，下一次请求即生效（正文每次从库里读）；
- `catalog()` 只是"书名清单"，启动时与每次请求前刷新到内存，
  用于拼 `read_guide` 的工具描述（工具描述是静态 JSON，没法在模块导入时取库）；
- 早期版本用 `backend/content/guides/*.md` 做种子，已全部入库后删除，不再有文件副本。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.db import db, fetch_all, fetch_one

MAX_GUIDE_CHARS = 4000

# 内存里的"书名清单"，只用于拼工具描述
_CATALOG: list[dict[str, Any]] = []


def _row_to_item(row: dict[str, Any]) -> dict[str, Any]:
    keywords = row.get("keywords") or []
    if isinstance(keywords, str):  # 兼容 JSON 列被驱动当成字符串返回的情况
        keywords = [item for item in keywords.strip("[]").replace('"', "").split(",") if item]
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row.get("category") or "通用",
        "when": row.get("applies_when") or "",
        "keywords": [str(item) for item in keywords],
    }


async def refresh(conn: AsyncConnection | None = None) -> int:
    """重新加载书名清单，返回篇数。传 conn 可复用当前事务。"""
    global _CATALOG
    if conn is None:
        async with db.connect() as own:
            return await refresh(own)
    rows = await fetch_all(
        conn,
        "SELECT id,name,category,applies_when,keywords FROM guides "
        "WHERE enabled=1 ORDER BY category,id",
    )
    _CATALOG = [_row_to_item(row) for row in rows]
    return len(_CATALOG)


def catalog() -> list[dict[str, Any]]:
    return [dict(item) for item in _CATALOG]


def catalog_text() -> str:
    return "\n".join(
        f"- {item['id']}｜{item['name']}｜适用于：{item['when'] or item['category']}"
        for item in _CATALOG
    )


def catalog_ids() -> list[str]:
    return [item["id"] for item in _CATALOG]


async def read_guide(conn: AsyncConnection, guide_id: str) -> dict[str, Any] | None:
    """按编号或名称直读全文（单篇上限 4000 字）。正文每次从库里取，改库即生效。"""
    key = str(guide_id or "").strip()
    if not key:
        return None
    sql = (
        "SELECT id,name,category,applies_when,keywords,content FROM guides "
        "WHERE enabled=1 AND ({cond}) LIMIT 1"
    )
    row = await fetch_one(conn, sql.format(cond="id=:key OR name=:key"), {"key": key})
    if not row:
        row = await fetch_one(conn, sql.format(cond="id=:key"), {"key": key.lower()})
    if not row:
        return None
    content = str(row.get("content") or "")
    truncated = len(content) > MAX_GUIDE_CHARS
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row.get("category") or "通用",
        "content": content[:MAX_GUIDE_CHARS] + "…（后文已省略）" if truncated else content,
        "truncated": truncated,
        "length": len(content),
    }
