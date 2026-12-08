"""把历史消息里「问题数组」形态的 questions 规整成卡片对象。

背景：早期 `ask_user` 产出的问题卡片直接存成数组
（`payload.questions = [{...}, {...}]`），前端按对象遍历时会报错。
现在统一存成 `{"intro": "", "questions": [...]}`。

本脚本可重复执行：已经是对象的记录不会被改动。

用法：
    python ops/fix_question_cards.py --dry-run
    python ops/fix_question_cards.py
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.db import db, execute, fetch_all

SELECT_SQL = (
    "SELECT id FROM chat_messages "
    "WHERE JSON_TYPE(JSON_EXTRACT(payload,'$.questions')) = 'ARRAY'"
)

UPDATE_SQL = (
    "UPDATE chat_messages "
    "SET payload = JSON_SET(payload, '$.questions', "
    "JSON_OBJECT('intro', '', 'questions', JSON_EXTRACT(payload, '$.questions'))) "
    "WHERE id = :id"
)


async def run(*, dry: bool) -> None:
    async with db.connect() as conn:
        rows = await fetch_all(conn, SELECT_SQL)
        print(f"发现 {len(rows)} 条数组形态的 questions")
        if dry:
            for row in rows[:20]:
                print(f"  [dry] {row['id']}")
            if len(rows) > 20:
                print(f"  … 另有 {len(rows) - 20} 条")
            return
        for row in rows:
            await execute(conn, UPDATE_SQL, {"id": row["id"]})
        print(f"已规整 {len(rows)} 条")


async def _run_and_dispose(*args, **kwargs) -> None:
    try:
        await run(*args, **kwargs)
    finally:
        await db.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="规整历史问题卡片形态")
    parser.add_argument("--dry-run", action="store_true", help="只统计，不修改")
    args = parser.parse_args()
    asyncio.run(_run_and_dispose(dry=args.dry_run))


if __name__ == "__main__":
    main()
