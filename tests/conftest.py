"""测试夹具：内存内 ASGI 客户端 + 已登录会话。

数据库层不做 mock —— 会话、权限、事务这些正是要验证的东西。
测试账号与测试组织由本文件自己创建、结束后删除，**不依赖任何 seed 脚本**，
所以跑测试不会污染正式数据。
"""

from __future__ import annotations

import httpx
import pytest
import pytest_asyncio

from backend.core.db import db, execute, fetch_one
from backend.core.util import new_id, now_iso
from backend.main import app
from backend.services import accounts

TEST_ADMIN = ("pytest_admin", "pytest-pass")
TEST_MEMBER = ("pytest_member", "pytest-pass")
TEST_ORG = "pytest 测试组织"
TEST_UNIT = "pytest 测试部门"

# 清理时按 user_id 删的表
_USER_TABLES = (
    "sessions",
    "user_profiles",
    "org_members",
    "org_memberships",
    "messages",
    "chat_conversations",
    "chat_messages",
    "chat_snapshots",
    "conversation_digests",
    "chat_documents",
    "chat_attachments",
    "local_cases",
    "qualification_requests",
)


@pytest_asyncio.fixture(scope="session", autouse=True)
async def test_dataset():
    async with db.connect() as conn:
        root = await fetch_one(
            conn, "SELECT id FROM org_units WHERE parent_id IS NULL AND name=:n", {"n": TEST_ORG}
        )
        if root:
            org_id = root["id"]
        else:
            org_id = new_id()
            stamp = now_iso()
            await execute(
                conn,
                "INSERT INTO org_units(id,org_id,name,parent_id,created_at) "
                "VALUES(:i,:i,:n,NULL,:t)",
                {"i": org_id, "n": TEST_ORG, "t": stamp},
            )
            await execute(
                conn,
                "INSERT INTO org_units(id,org_id,name,parent_id,created_at) "
                "VALUES(:i,:o,:n,:p,:t)",
                {"i": new_id(), "o": org_id, "n": TEST_UNIT, "p": org_id, "t": stamp},
            )

        ids: dict[str, str] = {}
        for username, password in (TEST_ADMIN, TEST_MEMBER):
            row = await accounts.find_by_username(conn, username)
            ids[username] = (
                row["id"]
                if row
                else await accounts.create_user(
                    conn, username=username, password=password, role="admin"
                )
            )
        admin_id = ids[TEST_ADMIN[0]]
        if not await fetch_one(
            conn, "SELECT 1 AS ok FROM org_memberships WHERE user_id=:u", {"u": admin_id}
        ):
            await execute(
                conn,
                "INSERT INTO org_memberships(org_id,user_id,role,created_at) "
                "VALUES(:o,:u,'admin',:t)",
                {"o": org_id, "u": admin_id, "t": now_iso()},
            )
            await execute(
                conn,
                "INSERT INTO org_members(unit_id,user_id,title,created_at) "
                "VALUES(:o,:u,'主管理员',:t)",
                {"o": org_id, "u": admin_id, "t": now_iso()},
            )
    yield ids
    async with db.connect() as conn:
        for user_id in ids.values():
            for table in _USER_TABLES:
                await execute(conn, f"DELETE FROM {table} WHERE user_id=:u", {"u": user_id})
            await execute(conn, "DELETE FROM users WHERE id=:u", {"u": user_id})
        await execute(conn, "DELETE FROM org_units WHERE org_id=:o OR id=:o", {"o": org_id})


@pytest_asyncio.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as instance:
        yield instance


async def login(client: httpx.AsyncClient, username: str, password: str) -> httpx.AsyncClient:
    response = await client.post(
        "/api/local-auth/login", json={"username": username, "password": password}
    )
    assert response.status_code == 200, response.text
    return client


@pytest_asyncio.fixture
async def admin_client(client):
    return await login(client, *TEST_ADMIN)


@pytest_asyncio.fixture
async def member_client(client):
    return await login(client, *TEST_MEMBER)


@pytest.fixture
def anyio_backend():
    return "asyncio"
