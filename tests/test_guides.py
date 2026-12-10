"""指导文档库（DB 版）：清单刷新 + 正文直读 + 与种子文件的一致性。"""

from __future__ import annotations

import pytest

from backend.ai import guides
from backend.core.db import db, execute, fetch_one
from backend.core.util import now_iso

GUIDE_ID = "pytest-guide"


@pytest.fixture(scope="module", autouse=True)
async def cleanup_guide():
    yield
    async with db.connect() as conn:
        await execute(conn, "DELETE FROM guides WHERE id=:id", {"id": GUIDE_ID})
    await guides.refresh()


@pytest.mark.asyncio
async def test_guides_come_from_database():
    async with db.connect() as conn:
        await execute(
            conn,
            "INSERT INTO guides(id,name,category,applies_when,keywords,content,enabled,updated_at) "
            "VALUES(:id,'pytest 指南','测试','验证用','[\"测试\"]','正文若干字',1,:t) "
            "ON DUPLICATE KEY UPDATE content=VALUES(content)",
            {"id": GUIDE_ID, "t": now_iso()},
        )
        total = await guides.refresh(conn)

    assert total >= 1
    assert GUIDE_ID in guides.catalog_ids()
    assert GUIDE_ID in guides.catalog_text()

    async with db.connect() as conn:
        guide = await guides.read_guide(conn, GUIDE_ID)
        by_name = await guides.read_guide(conn, "pytest 指南")
        missing = await guides.read_guide(conn, "no-such-guide")
    assert guide and guide["content"] == "正文若干字"
    assert guide["name"] == "pytest 指南"
    assert by_name and by_name["id"] == GUIDE_ID
    assert missing is None


@pytest.mark.asyncio
async def test_disabled_guide_is_invisible():
    async with db.connect() as conn:
        await execute(conn, "UPDATE guides SET enabled=0 WHERE id=:id", {"id": GUIDE_ID})
        await guides.refresh(conn)
        guide = await guides.read_guide(conn, GUIDE_ID)
    assert GUIDE_ID not in guides.catalog_ids()
    assert guide is None


@pytest.mark.asyncio
async def test_seeded_guides_are_present():
    """迁移后真库里至少有种子文档，避免 read_guide 全空。"""
    async with db.connect() as conn:
        await guides.refresh(conn)
        row = await fetch_one(conn, "SELECT COUNT(*) AS c FROM guides WHERE enabled=1")
    assert int(row["c"] if row else 0) >= 1
