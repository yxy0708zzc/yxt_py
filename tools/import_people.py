"""批量导入人员（我们自己用的工具，不属于业务代码）。

用法：
    python tools/import_people.py people.json --dry-run          # 只看会发生什么
    python tools/import_people.py people.json                    # 只导入已存在的组织/部门
    python tools/import_people.py people.json --create-org --create-units
    python tools/import_people.py people.json --update           # 同步部门/职位/角色

people.json：

    {
      "org": "示范社区",
      "people": [
        {"name": "张三", "username": "zhangsan", "password": "abc12345",
         "unit": "综合办", "title": "主任", "role": "admin"},
        {"name": "李四", "username": "lisi", "password": "abc12345", "unit": "综合办"}
      ]
    }

顶层也可以直接是数组，此时用 --org 指定组织。

规则与后端接口一致：
- 一人一个组织、一人一个部门；已在别处的**跳过并提示**，不会自动搬走
- 账号已存在则跳过（加 --update 可更新组织角色与部门职位）
- 组织 / 部门不存在时，只有显式加 --create-org / --create-units 才会自动创建
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.db import db, execute, fetch_one  # noqa: E402
from backend.core.util import new_id, now_iso  # noqa: E402
from backend.services import accounts  # noqa: E402

ORG_ROLES = {"admin", "manager", "member"}


def load_plan(path: Path) -> tuple[str, list[dict]]:
    raw = json.loads(path.read_text("utf-8"))
    if isinstance(raw, list):
        return "", [item for item in raw if isinstance(item, dict)]
    return str(raw.get("org") or "").strip(), [
        item for item in (raw.get("people") or []) if isinstance(item, dict)
    ]


async def run(
    plan_path: Path,
    *,
    org_arg: str,
    create_org: bool,
    create_units: bool,
    update: bool,
    dry: bool,
    allow_weak: bool = False,
) -> None:
    file_org, people = load_plan(plan_path)
    org_name = (org_arg or file_org).strip()
    if not org_name:
        print('缺少组织名：JSON 里写 "org"，或用 --org 指定')
        return
    if not people:
        print("people.json 里没有人员")
        return

    created = skipped = placed = warned = 0
    async with db.connect() as conn:
        root = await fetch_one(
            conn, "SELECT id,name FROM org_units WHERE parent_id IS NULL AND name=:n", {"n": org_name}
        )
        if root:
            org_id = root["id"]
            print(f"组织：{org_name}")
        elif create_org:
            org_id = new_id()
            stamp = now_iso()
            print(f"组织：{org_name}（新建）")
            if not dry:
                await execute(
                    conn,
                    "INSERT INTO org_units(id,org_id,name,parent_id,created_at) "
                    "VALUES(:i,:i,:n,NULL,:t)",
                    {"i": org_id, "n": org_name, "t": stamp},
                )
        else:
            print(f"组织不存在：{org_name}（加 --create-org 可自动创建）")
            return

        units = (
            {row["name"]: row["id"] for row in await accounts.org_units(conn, org_id)}
            if not dry or root
            else {}
        )

        for item in people:
            name = str(item.get("name") or "").strip()
            username = str(item.get("username") or name).strip()
            password = str(item.get("password") or "")
            role = str(item.get("role") or "member").strip()
            role = role if role in ORG_ROLES else "member"
            unit_name = str(item.get("unit") or "").strip()
            title = str(item.get("title") or "").strip()

            if not name or not username:
                print(f"  跳过：缺姓名或登录名 {item}")
                warned += 1
                continue

            row = await accounts.find_by_username(conn, username)
            if row:
                user_id = row["id"]
                print(f"  账号已存在：{username}")
                skipped += 1
            else:
                if not password:
                    print(f"  跳过：{username} 没有初始密码")
                    warned += 1
                    continue
                if len(password) < 6 and not allow_weak:
                    print(f"  跳过：{username} 的初始密码少于 6 位（加 --allow-weak 可放行）")
                    warned += 1
                    continue
                if dry:
                    print(f"  [dry] 新建账号：{username}（{name}，{role}）")
                    print(f"  [dry] 加入组织：{username} → {org_name}")
                    if unit_name:
                        print(f"  [dry] 部门：{username} → {unit_name} {title}".rstrip())
                    created += 1
                    placed += 1
                    continue
                user_id = await accounts.create_user(
                    conn, username=username, password=password, role=role
                )
                await accounts.save_profile(conn, user_id, {"name": name})
                print(f"  新建账号：{username}（{name}，{role}）")
                created += 1

            membership = await accounts.membership_of(conn, user_id)
            if membership and membership["org_id"] != org_id:
                print(f"  跳过：{username} 已属于其他组织")
                warned += 1
                continue
            if not membership:
                if dry:
                    print(f"  [dry] 加入组织：{username} → {org_name}")
                else:
                    await execute(
                        conn,
                        "INSERT INTO org_memberships(org_id,user_id,role,created_at) "
                        "VALUES(:o,:u,:r,:t)",
                        {"o": org_id, "u": user_id, "r": role, "t": now_iso()},
                    )
                placed += 1
            elif update and membership["role"] != role and not dry:
                await execute(
                    conn,
                    "UPDATE org_memberships SET role=:r WHERE user_id=:u",
                    {"r": role, "u": user_id},
                )

            if not unit_name:
                continue
            unit_id = units.get(unit_name)
            if not unit_id:
                if not create_units:
                    print(f"  跳过部门：{unit_name} 不存在（加 --create-units 可自动创建）")
                    warned += 1
                    continue
                if dry:
                    print(f"  [dry] 新建部门：{unit_name}")
                    units[unit_name] = "__dry__"
                    continue
                unit_id = await accounts.create_unit(conn, org_id, unit_name, org_id)
                units[unit_name] = unit_id
                print(f"  新建部门：{unit_name}")

            current = await fetch_one(
                conn,
                "SELECT m.unit_id,ou.name FROM org_members m "
                "JOIN org_units ou ON ou.id=m.unit_id WHERE m.user_id=:u",
                {"u": user_id},
            )
            if current and current["unit_id"] != unit_id:
                print(f"  跳过部门：{username} 已在「{current['name']}」，需先移出")
                warned += 1
                continue
            if dry:
                print(f"  [dry] 部门：{username} → {unit_name} {title}".rstrip())
                continue
            await execute(
                conn,
                "INSERT INTO org_members(unit_id,user_id,title,created_at) "
                "VALUES(:u,:uid,:t,:now) ON DUPLICATE KEY UPDATE title=VALUES(title)",
                {"u": unit_id, "uid": user_id, "t": title[:64], "now": now_iso()},
            )
            print(f"  部门：{username} → {unit_name} {title}".rstrip())

    print(f"\n完成：新建 {created}，已存在 {skipped}，加入组织 {placed}，告警 {warned}")
    if dry:
        print("（dry-run 未写入任何数据）")


def main() -> None:
    parser = argparse.ArgumentParser(description="批量导入人员")
    parser.add_argument("plan", type=Path, help="people.json 路径")
    parser.add_argument("--org", default="", help="组织名（JSON 里没有 org 时使用）")
    parser.add_argument("--create-org", action="store_true", help="组织不存在时自动创建")
    parser.add_argument("--create-units", action="store_true", help="部门不存在时自动创建")
    parser.add_argument("--update", action="store_true", help="已存在的账号同步部门/职位/角色")
    parser.add_argument("--allow-weak", action="store_true", help="允许少于 6 位的初始密码（仅本地演示）")
    parser.add_argument("--dry-run", action="store_true", help="只打印，不写库")
    args = parser.parse_args()

    if not args.plan.is_file():
        print(f"找不到文件：{args.plan}")
        return
    asyncio.run(
        _run_and_dispose(
            args.plan,
            org_arg=args.org,
            create_org=args.create_org,
            create_units=args.create_units,
            update=args.update,
            dry=args.dry_run,
            allow_weak=args.allow_weak,
        )
    )


async def _run_and_dispose(*args, **kwargs) -> None:
    """保证连接池先关再退出事件循环，否则 aiomysql 会在循环关闭后报错。"""
    try:
        await run(*args, **kwargs)
    finally:
        await db.dispose()


if __name__ == "__main__":
    main()
