"""登录 / 会话 / 组织树 / 权限。"""

from __future__ import annotations

import pytest

USERNAME = "pytest_admin"
PASSWORD = "pytest-pass"
ORG_NAME = "pytest 测试组织"
UNIT_NAME = "pytest 测试部门"


@pytest.mark.asyncio
async def test_login_rejects_wrong_password(client):
    response = await client.post(
        "/api/local-auth/login", json={"username": USERNAME, "password": "wrong-password"}
    )
    assert response.status_code == 401
    assert response.json()["code"] == "INVALID_CREDENTIALS"


@pytest.mark.asyncio
async def test_login_sets_cookie_and_me_returns_user(client):
    response = await client.post(
        "/api/local-auth/login", json={"username": USERNAME, "password": PASSWORD}
    )
    assert response.status_code == 200
    assert "yxt_session" in response.cookies
    user = response.json()["user"]
    assert user["username"] == USERNAME
    assert user["role"] == "admin"
    assert user["isSuperAdmin"] is False

    me = await client.get("/api/local-auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == USERNAME


@pytest.mark.asyncio
async def test_protected_endpoint_requires_login(client):
    response = await client.get("/api/local-auth/messages")
    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHORIZED"


@pytest.mark.asyncio
async def test_org_tree_returns_units(admin_client):
    response = await admin_client.get("/api/local-auth/org/tree")
    assert response.status_code == 200
    data = response.json()
    names = {unit["name"] for unit in data["units"]}
    assert {ORG_NAME, UNIT_NAME} <= names
    assert data["org"]["name"] == ORG_NAME


@pytest.mark.asyncio
async def test_logout_clears_session(admin_client):
    response = await admin_client.post("/api/local-auth/logout")
    assert response.status_code == 200
    me = await admin_client.get("/api/local-auth/me")
    assert me.status_code == 200
    assert me.json()["user"] is None
