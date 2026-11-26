"""平台管理员（开发者侧）：凭据来自 .env，不入库。"""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_platform_login_and_overview(client):
    response = await client.post(
        "/api/manage/login", json={"username": "admin", "password": "yxt-admin-2026"}
    )
    assert response.status_code == 200, response.text
    assert "yxt_platform" in response.cookies

    me = await client.get("/api/manage/me")
    assert me.status_code == 200
    assert me.json()["user"]["role"] == "platform_admin"

    overview = await client.get("/api/manage/overview")
    assert overview.status_code == 200
    data = overview.json()
    assert data["counts"]["users"] >= 1
    assert "pending" in data


@pytest.mark.asyncio
async def test_platform_login_rejects_wrong_password(client):
    response = await client.post(
        "/api/manage/login", json={"username": "admin", "password": "wrong"}
    )
    assert response.status_code == 401
    assert response.json()["code"] == "INVALID_CREDENTIALS"


@pytest.mark.asyncio
async def test_platform_endpoints_require_login(client):
    response = await client.get("/api/manage/overview")
    assert response.status_code == 401
    assert response.json()["code"] == "PLATFORM_LOGIN_REQUIRED"


@pytest.mark.asyncio
async def test_normal_user_cannot_use_platform_session(admin_client):
    response = await admin_client.get("/api/manage/overview")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_platform_lists_are_available(client):
    """冒烟：管理端几个列表接口不能因为表结构改动而 500。"""
    login = await client.post(
        "/api/manage/login", json={"username": "admin", "password": "yxt-admin-2026"}
    )
    assert login.status_code == 200, login.text
    assert (await client.get("/api/manage/organizations")).status_code == 200
    assert (await client.get("/api/manage/applications")).status_code == 200
