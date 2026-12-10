"""插件市场：清单校验、市场列表、安装 / 关闭 / 卸载，以及管理端上传。"""

from __future__ import annotations

import io
import json
import zipfile

import pytest

from backend.api.plugins import parse_manifest, read_manifest_file
from backend.core.errors import ApiError


def build_package(manifest: dict, files: dict[str, bytes] | None = None) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
        for name, payload in (files or {}).items():
            archive.writestr(name, payload)
    return buffer.getvalue()


GOOD_MANIFEST = {
    "slug": "test-pack",
    "name": "测试插件",
    "version": "1.0.0",
    "summary": "测试用声明式插件",
    "category": "测试",
    "icon": "🧪",
    "description": "只用于自动化测试。",
    "capabilities": {
        "prompt_fragments": ["回答时先给一句结论。"],
        "modes": [],
        "tools": [],
        "links": [{"label": "资料库", "href": "/workspace/library"}],
    },
}


def test_manifest_requires_valid_slug_and_version():
    with pytest.raises(ApiError):
        parse_manifest(json.dumps({**GOOD_MANIFEST, "slug": "Bad Slug"}).encode())
    with pytest.raises(ApiError):
        parse_manifest(json.dumps({**GOOD_MANIFEST, "version": "1.0"}).encode())
    with pytest.raises(ApiError):
        parse_manifest(b"{not json")


def test_manifest_rejects_unknown_fields_and_long_fragments():
    with pytest.raises(ApiError):
        parse_manifest(json.dumps({**GOOD_MANIFEST, "scripts": "rm -rf /"}).encode())
    too_long = {**GOOD_MANIFEST, "capabilities": {"prompt_fragments": ["长" * 700]}}
    with pytest.raises(ApiError):
        parse_manifest(json.dumps(too_long).encode())
    with pytest.raises(ApiError):
        parse_manifest(
            json.dumps(
                {
                    **GOOD_MANIFEST,
                    "capabilities": {"links": [{"label": "外站", "href": "https://example.com"}]},
                }
            ).encode()
        )


def test_read_manifest_from_zip():
    raw = build_package(GOOD_MANIFEST, {"README.md": b"# demo"})
    manifest, payload = read_manifest_file(raw)
    assert manifest.slug == "test-pack"
    assert payload.startswith(b"{")


@pytest.mark.asyncio
async def test_plugins_require_login(client):
    for path in ("plugins", "plugins/test-pack"):
        response = await client.get(f"/api/local-auth/{path}")
        assert response.status_code == 401, path


@pytest.mark.asyncio
async def test_plugin_install_toggle_uninstall(admin_client):
    response = await admin_client.get("/api/local-auth/plugins")
    assert response.status_code == 200, response.text
    plugins = response.json()["plugins"]
    if not plugins:
        pytest.skip("市场里还没有插件")
    slug = plugins[0]["slug"]

    installed = await admin_client.post(f"/api/local-auth/plugins/{slug}/install", json={})
    assert installed.status_code == 200, installed.text
    assert installed.json()["enabled"] is True

    off = await admin_client.post(
        f"/api/local-auth/plugins/{slug}/toggle", json={"enabled": False}
    )
    assert off.status_code == 200, off.text
    assert off.json()["enabled"] is False

    detail = (await admin_client.get(f"/api/local-auth/plugins/{slug}")).json()["plugin"]
    assert detail["installed"] is True
    assert detail["enabled"] is False

    removed = await admin_client.post(f"/api/local-auth/plugins/{slug}/uninstall")
    assert removed.status_code == 200, removed.text
    after = (await admin_client.get(f"/api/local-auth/plugins/{slug}")).json()["plugin"]
    assert after["installed"] is False


@pytest.mark.asyncio
async def test_plugin_upload_requires_platform_admin(admin_client):
    raw = build_package({**GOOD_MANIFEST, "slug": "test-pack-auth"})
    response = await admin_client.post(
        "/api/manage/plugins/upload",
        files={"file": ("test-pack.zip", raw, "application/zip")},
        data={"changelog": "测试上传"},
    )
    # 普通账号（admin_client）不是平台管理员，必须被拦住
    assert response.status_code in (401, 403), response.text
