"""给已存在的库补齐 schema.sql 里新增的列（新建库不需要跑）。

`backend/schema.sql` 是表结构的唯一来源，但它用的是 `CREATE TABLE IF NOT EXISTS`，
表已经存在时不会补新列。本脚本按 information_schema 比对，缺哪列加哪列，可重复执行。

用法：
    python ops/migrate_columns.py --dry-run
    python ops/migrate_columns.py
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.db import db, execute, fetch_all

# (表, 列, 列定义)
COLUMNS: list[tuple[str, str, str]] = [
    ("local_cases", "source", "VARCHAR(200) NOT NULL DEFAULT ''"),
    # 对话软删除：用户删除后只在界面隐藏，库里保留备查
    ("chat_conversations", "deleted_at", "VARCHAR(32) NOT NULL DEFAULT ''"),
    ("chat_messages", "deleted_at", "VARCHAR(32) NOT NULL DEFAULT ''"),
    # 登录保护：连续失败 5 次锁 10 分钟
    ("users", "failed_attempts", "INT NOT NULL DEFAULT 0"),
    ("users", "locked_until", "VARCHAR(32) NOT NULL DEFAULT ''"),
]


async def run(*, dry: bool) -> None:
    async with db.connect() as conn:
        for table, column, definition in COLUMNS:
            rows = await fetch_all(
                conn,
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_schema = DATABASE() AND table_name = :table AND column_name = :column",
                {"table": table, "column": column},
            )
            if rows:
                print(f"  {table}.{column} 已存在")
                continue
            if dry:
                print(f"  [dry] ALTER TABLE {table} ADD COLUMN {column} {definition}")
                continue
            await execute(conn, f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
            print(f"  已添加 {table}.{column}")


async def _run_and_dispose(*args, **kwargs) -> None:
    try:
        await run(*args, **kwargs)
    finally:
        await db.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="补齐 schema.sql 新增的列")
    parser.add_argument("--dry-run", action="store_true", help="只打印，不执行")
    args = parser.parse_args()
    asyncio.run(_run_and_dispose(dry=args.dry_run))


if __name__ == "__main__":
    main()
