"""创建管理员账号（生产/部署用）。

账号密码不写在代码里，也不写进 README：
- 交互式：python ops/create_admin.py
- 带参数：python ops/create_admin.py --username 张三 --password ********
- 随机密码：python ops/create_admin.py --username 张三 --random-password
- 也可用环境变量：YXT_BOOTSTRAP_ADMIN_USERNAME / YXT_BOOTSTRAP_ADMIN_PASSWORD

密码只保存 argon2 哈希，无法反查；忘记只能重置。
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.db import db, execute, fetch_one  # noqa: E402
from backend.services import accounts  # noqa: E402


async def create(username: str, password: str, *, super_admin: bool = True) -> None:
    await db.init_schema(Path(ROOT) / "backend" / "schema.sql")
    async with db.connect() as conn:
        user_id = await accounts.create_user(
            conn, username=username, password=password, role="admin", kind="admin"
        )
        if super_admin:
            await execute(
                conn, "UPDATE users SET is_super_admin=1 WHERE id=:id", {"id": user_id}
            )
        total = await fetch_one(conn, "SELECT COUNT(*) AS c FROM users")
    print(f"已创建管理员：{username}（当前账号总数 {total['c']}）")


def main() -> None:
    parser = argparse.ArgumentParser(description="创建管理员账号")
    parser.add_argument("--username", default="", help="登录名")
    parser.add_argument("--password", default="", help="密码（不传则交互输入）")
    parser.add_argument("--random-password", action="store_true", help="生成随机密码并打印一次")
    args = parser.parse_args()

    username = (args.username or input("登录名：")).strip()
    if not username:
        raise SystemExit("登录名不能为空")

    if args.random_password:
        password = secrets.token_urlsafe(12)
        print(f"随机密码（只显示这一次，请立即保存）：{password}")
    else:
        password = args.password or getpass.getpass("密码：")
    if len(password) < 6:
        raise SystemExit("密码至少 6 位")

    asyncio.run(create(username, password))


if __name__ == "__main__":
    main()
