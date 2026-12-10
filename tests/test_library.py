"""资料库浏览接口：三个库的列表 / 详情 / 搜索，以及未登录拦截。"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from backend.core.db import db, execute
from backend.core.util import now_iso


@pytest.mark.asyncio
async def test_library_requires_login(client):
    for path in ("library/counts", "library/cases", "library/laws", "library/guides"):
        response = await client.get(f"/api/local-auth/{path}")
        assert response.status_code == 401, path


@pytest.mark.asyncio
async def test_library_counts_and_lists(admin_client):
    counts = await admin_client.get("/api/local-auth/library/counts")
    assert counts.status_code == 200, counts.text
    data = counts.json()
    assert set(data) == {"cases", "laws", "guides"}

    for path in ("cases", "laws", "guides"):
        response = await admin_client.get(f"/api/local-auth/library/{path}")
        assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_library_guide_detail_matches_list(admin_client):
    listing = (await admin_client.get("/api/local-auth/library/guides")).json()["guides"]
    if not listing:
        pytest.skip("库里还没有指导文档")
    guide_id = listing[0]["id"]
    detail = await admin_client.get(f"/api/local-auth/library/guides/{guide_id}")
    assert detail.status_code == 200, detail.text
    guide = detail.json()["guide"]
    assert guide["id"] == guide_id
    assert guide["content"]


@pytest.mark.asyncio
async def test_library_search_matches_keyword(admin_client):
    listing = (await admin_client.get("/api/local-auth/library/guides")).json()["guides"]
    if not listing:
        pytest.skip("库里还没有指导文档")
    keyword = listing[0]["name"][:4]
    hits = (await admin_client.get("/api/local-auth/library/guides", params={"q": keyword})).json()
    assert any(item["id"] == listing[0]["id"] for item in hits["guides"])

    misses = (
        await admin_client.get("/api/local-auth/library/guides", params={"q": "不存在的关键词XYZ"})
    ).json()
    assert misses["guides"] == []


@pytest.mark.asyncio
async def test_library_case_detail_and_404(admin_client):
    missing = await admin_client.get("/api/local-auth/library/cases/no-such-case")
    assert missing.status_code == 404
    assert missing.json()["code"] == "CASE_NOT_FOUND"

    async with db.connect() as conn:
        owner = (
            await conn.execute(
                text("SELECT id FROM users WHERE username='pytest_admin' LIMIT 1")
            )
        ).first()
        await execute(
            conn,
            "INSERT INTO local_cases(id,user_id,payload,source,status,created_at,updated_at) "
            "VALUES('pytest-library-case',:owner,:payload,'pytest','approved',:t,:t) "
            "ON DUPLICATE KEY UPDATE payload=VALUES(payload)",
            {
                "owner": owner[0],
                "payload": '{"title":"pytest 资料库案例","category":"测试","province":"广西壮族自治区","city":"北海市","benefit":"用于验证资料库详情接口"}',
                "t": now_iso(),
            },
        )
    try:
        listing = (await admin_client.get("/api/local-auth/library/cases")).json()["cases"]
        assert any(item["id"] == "pytest-library-case" for item in listing)
        detail = await admin_client.get("/api/local-auth/library/cases/pytest-library-case")
        assert detail.status_code == 200
        assert detail.json()["case"]["title"] == "pytest 资料库案例"
        assert "北海市" in listing[0]["region"] or listing[0]["region"]
    finally:
        async with db.connect() as conn:
            await execute(conn, "DELETE FROM local_cases WHERE id='pytest-library-case'")
