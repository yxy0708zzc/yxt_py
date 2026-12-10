"""站点级兼容接口：/api/v1/site/update 的桩返回（旧 Node 契约，带 data 包装）。"""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_site_update_returns_no_update(client):
    response = await client.get("/api/v1/site/update")
    assert response.status_code == 200, response.text
    payload = response.json()["data"]
    assert payload["update"] is None
    assert payload["current_version"]
    assert payload["check_message"]
