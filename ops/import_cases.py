"""导入案例到大库 `local_cases`（大库只允许导入；用户上传走 `user_cases`）。

用法：
    python ops/import_cases.py cases.json --source "民政部案例集" --dry-run
    python ops/import_cases.py cases.json --source "市级优秀案例（2025）"
    python ops/import_cases.py cases.json --source "..." --update      # 已存在的 id 覆盖

cases.json（顶层也可以是数组）：

    {
      "cases": [
        {
          "id": "case-2026-001",
          "title": "老旧小区加装电梯协商",
          "category": "议事协商",
          "province": "北京市", "city": "北京市", "district": "海淀区",
          "region_code": "110108",
          "summary_background": "……",
          "summary_approach": "……",
          "summary_outcome": "……",
          "summary_reusable": "……",
          "benefit": "……",
          "body": "……",
          "tags": ["电梯", "协商"]
        }
      ]
    }

约定：
- `--source` 必填，写进 `local_cases.source`，前端详情页展示来源；
- 导入固定 `status='approved'`，导入即进入 AI 检索与案例库页面；
- id 缺省时自动生成；默认跳过已存在的 id，加 `--update` 才覆盖；
- 用户上传的案例不经过本脚本，它们存在 `user_cases` 里。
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
from backend.core.util import json_dump, new_id, now_iso


def load_cases(path: Path) -> list[dict]:
    raw = json.loads(path.read_text("utf-8"))
    items = raw if isinstance(raw, list) else (raw.get("cases") or [])
    return [item for item in items if isinstance(item, dict)]


def build_payload(item: dict) -> dict:
    title = str(item.get("title") or "").strip()
    if not title:
        raise ValueError("有一条案例缺少 title")
    case_id = str(item.get("id") or "").strip() or new_id()
    stamp = now_iso()
    payload = {key: value for key, value in item.items() if key not in ("status", "user_id")}
    payload.update(
        {
            "id": case_id,
            "title": title,
            "created_at": payload.get("created_at") or stamp,
            "updated_at": stamp,
            "tags": payload.get("tags") or [],
            "view_count": payload.get("view_count") or 0,
        }
    )
    return payload


async def run(path: Path, *, source: str, dry: bool, update: bool) -> None:
    if not source.strip():
        raise ValueError("缺少 --source（案例来源），例如“民政部案例集”")
    items = load_cases(path)
    if not items:
        print("文件里没有案例条目。")
        return
    created = updated = skipped = 0
    async with db.connect() as conn:
        for item in items:
            payload = build_payload(item)
            case_id = payload["id"]
            existing = await fetch_one(
                conn, "SELECT id FROM local_cases WHERE id=:id", {"id": case_id}
            )
            if existing and not update:
                skipped += 1
                continue
            if dry:
                print(f"  [dry] {'更新' if existing else '新增'} {case_id}｜{payload['title']}")
                continue
            stamp = now_iso()
            if existing:
                await execute(
                    conn,
                    "UPDATE local_cases SET payload=:json,source=:source,status='approved',"
                    "updated_at=:now WHERE id=:id",
                    {
                        "json": json_dump(payload),
                        "source": source.strip(),
                        "now": stamp,
                        "id": case_id,
                    },
                )
                updated += 1
            else:
                await execute(
                    conn,
                    "INSERT INTO local_cases(id,user_id,payload,source,status,created_at,updated_at) "
                    "VALUES(:id,'',:json,:source,'approved',:now,:now)",
                    {
                        "id": case_id,
                        "json": json_dump(payload),
                        "source": source.strip(),
                        "now": stamp,
                    },
                )
                created += 1
    if dry:
        print(f"共 {len(items)} 条，dry-run 未写库（已存在且未加 --update 的 {skipped} 条会被跳过）。")
    else:
        print(f"完成：新增 {created} 条，更新 {updated} 条，跳过 {skipped} 条（来源：{source.strip()}）。")


async def _run_and_dispose(*args, **kwargs) -> None:
    """保证连接池先关再退出事件循环，否则 aiomysql 会在循环关闭后报错。"""
    try:
        await run(*args, **kwargs)
    finally:
        await db.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="导入案例到大库")
    parser.add_argument("path", type=Path, help="cases.json 路径")
    parser.add_argument("--source", required=True, help="案例来源，写进大库并展示在详情页")
    parser.add_argument("--dry-run", action="store_true", help="只检查，不写库")
    parser.add_argument("--update", action="store_true", help="已存在的 id 覆盖更新")
    args = parser.parse_args()
    try:
        asyncio.run(
            _run_and_dispose(args.path, source=args.source, dry=args.dry_run, update=args.update)
        )
    except (ValueError, FileNotFoundError, json.JSONDecodeError) as error:
        print(f"[错误] {error}")
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
