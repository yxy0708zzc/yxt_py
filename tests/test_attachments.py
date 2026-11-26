"""对话附件：上传 / 列表 / 删除与类型限制。"""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_upload_list_and_delete_attachment(admin_client):
    files = {"file": ("纪要.txt", "本周例会：充电桩选址、独居老人走访。".encode(), "text/plain")}
    data = {"conversation_id": "conv-test-att", "session_id": "sess-test-att"}
    uploaded = await admin_client.post("/api/v1/chat/attachments", files=files, data=data)
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["status"] == "ready"
    assert body["size"] > 0

    listed = await admin_client.get(
        "/api/v1/chat/attachments", params={"conversation_id": "conv-test-att"}
    )
    assert listed.status_code == 200
    assert [item["attachment_id"] for item in listed.json()["attachments"]] == [body["attachment_id"]]

    deleted = await admin_client.delete(f"/api/v1/chat/attachments/{body['attachment_id']}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    after = await admin_client.get(
        "/api/v1/chat/attachments", params={"conversation_id": "conv-test-att"}
    )
    assert after.json()["attachments"] == []


@pytest.mark.asyncio
async def test_upload_rejects_unsupported_type(admin_client):
    files = {"file": ("virus.exe", b"MZ", "application/octet-stream")}
    data = {"conversation_id": "conv-test-att2", "session_id": "sess-test-att2"}
    response = await admin_client.post("/api/v1/chat/attachments", files=files, data=data)
    assert response.status_code == 415
    assert response.json()["code"] == "UNSUPPORTED_FILE"


@pytest.mark.asyncio
async def test_attachment_requires_login(client):
    files = {"file": ("纪要.txt", b"hello", "text/plain")}
    data = {"conversation_id": "conv-test-att3", "session_id": "sess-test-att3"}
    response = await client.post("/api/v1/chat/attachments", files=files, data=data)
    assert response.status_code == 401
