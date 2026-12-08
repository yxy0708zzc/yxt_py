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
    assert (await client.get("/api/manage/qualifications")).status_code == 200
    assert (await client.get("/api/manage/cases")).status_code == 200

    users = await client.get("/api/manage/users")
    assert users.status_code == 200
    assert users.json()["users"], "至少应有一个账号"


@pytest.mark.asyncio
async def test_platform_metrics_range(client):
    """概览趋势：默认近 14 天，日期区间可指定，非法日期返回 400。"""
    login = await client.post(
        "/api/manage/login", json={"username": "admin", "password": "yxt-admin-2026"}
    )
    assert login.status_code == 200, login.text

    default = await client.get("/api/manage/metrics")
    assert default.status_code == 200
    payload = default.json()
    assert len(payload["days"]) == 14
    assert set(payload["series"]) == {
        "logins",
        "activeUsers",
        "messages",
        "documents",
        "newUsers",
        "cases",
    }
    for values in payload["series"].values():
        assert len(values) == len(payload["days"])

    ranged = await client.get("/api/manage/metrics", params={"from": "2026-01-01", "to": "2026-01-07"})
    assert ranged.status_code == 200
    assert ranged.json()["days"] == [f"2026-01-0{i}" for i in range(1, 8)]

    invalid = await client.get("/api/manage/metrics", params={"from": "2026-13-01"})
    assert invalid.status_code == 400
    assert invalid.json()["code"] == "INVALID_DATE"


@pytest.mark.asyncio
async def test_platform_users_filter_by_organization(client):
    """账号管理按组织筛选：无匹配组织时返回空列表，不报错。"""
    login = await client.post(
        "/api/manage/login", json={"username": "admin", "password": "yxt-admin-2026"}
    )
    assert login.status_code == 200, login.text

    organizations = (await client.get("/api/manage/organizations")).json()["organizations"]
    if organizations:
        org_id = organizations[0]["id"]
        response = await client.get("/api/manage/users", params={"orgId": org_id})
        assert response.status_code == 200
        assert all(item["orgId"] == org_id for item in response.json()["users"])
        assert "accounts" in organizations[0]

    empty = await client.get("/api/manage/users", params={"orgId": "no-such-org"})
    assert empty.status_code == 200
    assert empty.json()["users"] == []
