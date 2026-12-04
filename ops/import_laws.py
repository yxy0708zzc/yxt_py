"""导入法规到法律库（`laws` 表）。

用法：
    python ops/import_laws.py laws.json --dry-run      # 只检查格式与冲突，不写库
    python ops/import_laws.py laws.json                # 导入；已存在的 id 跳过
    python ops/import_laws.py laws.json --update       # 已存在的 id 覆盖更新

laws.json（顶层也可以是数组）：

    {
      "laws": [
        {
          "id": "wuye-guanli-tiaoli",
          "name": "物业管理条例",
          "category": "行政法规",
          "doc_no": "国务院令第379号",
          "effective": "2018-03-19",
          "scope": "全国",
          "keywords": "物业,业主,维修资金",
          "content": "第一条 ……\\n\\n第二条 ……"
        }
      ]
    }

约定：
- id 必填且建议用拼音短横线，检索结果会把它回给模型；
- category 建议只用：法律 / 行政法规 / 部门规章 / 地方性法规 / 地方政策 / 司法解释；
- content 用空行分段（模型检索时按段落取命中片段）；
- 默认跳过已存在的 id，避免覆盖人工修订过的内容；确实要覆盖时加 --update。
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.db import db, execute, fetch_one
from backend.core.util import now_iso

CATEGORIES = ("法律", "行政法规", "部门规章", "地方性法规", "地方政策", "司法解释")

_UPSERT_SQL = """
INSERT INTO laws (id, name, category, doc_no, effective, scope, keywords, content, status, created_at, updated_at)
VALUES (:id, :name, :category, :doc_no, :effective, :scope, :keywords, :content, 'active', :created_at, :updated_at)
ON DUPLICATE KEY UPDATE
  name = VALUES(name), category = VALUES(category), doc_no = VALUES(doc_no),
  effective = VALUES(effective), scope = VALUES(scope), keywords = VALUES(keywords),
  content = VALUES(content), status = VALUES(status), updated_at = VALUES(updated_at)
"""


def load_laws(path: Path) -> list[dict]:
    raw = json.loads(path.read_text("utf-8"))
    items = raw if isinstance(raw, list) else (raw.get("laws") or [])
    return [item for item in items if isinstance(item, dict)]


def normalize(item: dict, index: int) -> dict:
    law_id = str(item.get("id") or "").strip()
    if not law_id:
        raise ValueError(f"第 {index + 1} 条缺少 id")
    name = str(item.get("name") or "").strip()
    if not name:
        raise ValueError(f"{law_id} 缺少 name")
    content = str(item.get("content") or "").strip()
    if not content:
        raise ValueError(f"{law_id} 缺少 content")
    category = str(item.get("category") or "未分类").strip()
    if category not in CATEGORIES:
        print(f"  [提示] {law_id} 的 category「{category}」不在建议枚举内，仍会写入")
    return {
        "id": law_id,
        "name": name[:200],
        "category": category[:40],
        "doc_no": str(item.get("doc_no") or "").strip()[:100],
        "effective": str(item.get("effective") or "").strip()[:32],
        "scope": str(item.get("scope") or "").strip()[:100],
        "keywords": str(item.get("keywords") or "").strip()[:300],
        "content": content,
    }


async def run(path: Path, *, dry: bool, update: bool) -> None:
    rows = [normalize(item, index) for index, item in enumerate(load_laws(path))]
    if not rows:
        print("文件里没有法规条目。")
        return
    stamp = now_iso()
    created = updated = skipped = 0
    async with db.connect() as conn:
        for row in rows:
            existing = await fetch_one(conn, "SELECT id FROM laws WHERE id=:id", {"id": row["id"]})
            if existing and not update:
                skipped += 1
                continue
            if dry:
                print(f"  [dry] {'更新' if existing else '新增'} {row['id']}｜{row['name']}")
                continue
            await execute(
                conn,
                _UPSERT_SQL,
                {**row, "created_at": stamp, "updated_at": stamp},
            )
            if existing:
                updated += 1
            else:
                created += 1
    if dry:
        print(f"共 {len(rows)} 条，dry-run 未写库（已存在且未加 --update 的 {skipped} 条会被跳过）。")
    else:
        print(f"完成：新增 {created} 条，更新 {updated} 条，跳过 {skipped} 条。")


async def _run_and_dispose(*args, **kwargs) -> None:
    """保证连接池先关再退出事件循环，否则 aiomysql 会在循环关闭后报错。"""
    try:
        await run(*args, **kwargs)
    finally:
        await db.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="导入法规到法律库")
    parser.add_argument("path", type=Path, help="laws.json 路径")
    parser.add_argument("--dry-run", action="store_true", help="只检查，不写库")
    parser.add_argument("--update", action="store_true", help="已存在的 id 覆盖更新")
    args = parser.parse_args()
    try:
        asyncio.run(_run_and_dispose(args.path, dry=args.dry_run, update=args.update))
    except (ValueError, FileNotFoundError, json.JSONDecodeError) as error:
        print(f"[错误] {error}")
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
