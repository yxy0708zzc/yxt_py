"""插件市场（声明式插件，A 档）。

边界（重要）：
- 插件清单里**没有任何可执行代码**，只有 prompt_fragments（提示词片段）、
  modes（预留）、tools（预留）、links（入口链接）；后端只读不执行。
- 上传只有平台管理员能做（接口在 `backend/manager/api.py`，复用本文件的解析与落盘）。
- 普通用户可以列出、安装、卸载、启用/关闭；关闭后该插件内容**不再注入 AI**。
- 包体落在 `data/plugins/<slug>/<version>/`，DB 只存元数据与 zip 校验和。

数据表：plugins / plugin_versions / plugin_installs（见 `backend/schema.sql`）。
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import uuid
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import APIRouter, Body, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from backend.core.config import settings
from backend.core.db import db, execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import current_user
from backend.core.util import json_load, now_iso

router = APIRouter(prefix="/api/local-auth/plugins", tags=["plugins"])

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
# 声称的能力上限，防止一段提示词把上下文撑爆
MAX_FRAGMENT_CHARS = 600
MAX_TOTAL_CHARS = 4000
MAX_ZIP_BYTES = 5 * 1024 * 1024
MAX_UNZIP_BYTES = 20 * 1024 * 1024
ALLOWED_EXTS = {".md", ".json", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".svg"}


# ---------------------------------------------------------------------------
# 清单校验
# ---------------------------------------------------------------------------


class PluginLink(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=40)
    href: str = Field(min_length=1, max_length=200)


class PluginCapabilities(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt_fragments: list[str] = Field(default_factory=list, max_length=20)
    modes: list[str] = Field(default_factory=list, max_length=10)
    tools: list[str] = Field(default_factory=list, max_length=20)
    links: list[PluginLink] = Field(default_factory=list, max_length=10)


class PluginManifest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str
    name: str = Field(min_length=1, max_length=40)
    version: str
    summary: str = Field(default="", max_length=120)
    category: str = Field(default="其他", max_length=20)
    icon: str = Field(default="🧩", max_length=8)
    description: str = Field(default="", max_length=2000)
    changelog: str = Field(default="", max_length=500)
    capabilities: PluginCapabilities = Field(default_factory=PluginCapabilities)


def parse_manifest(raw: bytes) -> PluginManifest:
    """校验 manifest.json：字段白名单 + 版本号 + slug + 片段长度。"""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail(400, "MANIFEST_INVALID", "manifest.json 不是合法的 UTF-8 JSON")
    try:
        manifest = PluginManifest.model_validate(data)
    except ValidationError as error:
        first = error.errors()[0]
        field = ".".join(str(part) for part in first.get("loc", ())) or "manifest"
        fail(400, "MANIFEST_INVALID", f"清单字段不合法：{field} {first.get('msg', '')}")
    if not SLUG_RE.match(manifest.slug):
        fail(400, "MANIFEST_INVALID", "slug 只能是小写字母、数字和连字符（2–40 位）")
    if not VERSION_RE.match(manifest.version):
        fail(400, "MANIFEST_INVALID", "version 必须是 1.0.0 这样的三段版本号")
    for index, fragment in enumerate(manifest.capabilities.prompt_fragments, start=1):
        text = fragment.strip()
        if not text:
            fail(400, "MANIFEST_INVALID", f"第 {index} 段提示词为空")
        if len(text) > MAX_FRAGMENT_CHARS:
            fail(400, "MANIFEST_INVALID", f"第 {index} 段提示词超过 {MAX_FRAGMENT_CHARS} 字")
    total = sum(len(item.strip()) for item in manifest.capabilities.prompt_fragments)
    if total > MAX_TOTAL_CHARS:
        fail(400, "MANIFEST_INVALID", f"提示词合计超过 {MAX_TOTAL_CHARS} 字")
    for link in manifest.capabilities.links:
        if not link.href.startswith("/"):
            fail(400, "MANIFEST_INVALID", "入口链接只能是站内相对路径（以 / 开头）")
    return manifest


def plugins_root() -> Path:
    return settings.plugins_path


def store_package(raw: bytes, manifest: PluginManifest) -> dict[str, Any]:
    """把 zip 里的清单与资源解到 data/plugins/<slug>/<version>/，返回落盘信息。"""
    if len(raw) > MAX_ZIP_BYTES:
        fail(400, "PACKAGE_TOO_LARGE", f"插件包不能超过 {MAX_ZIP_BYTES // 1024 // 1024} MB")
    target = plugins_root() / manifest.slug / manifest.version
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True, exist_ok=True)
    written = 0
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        fail(400, "PACKAGE_INVALID", "上传的不是有效的 zip 文件")
    with archive:
        for info in archive.infolist():
            if info.is_dir():
                continue
            name = PurePosixPath(info.filename)
            if name.is_absolute() or ".." in name.parts:
                fail(400, "PACKAGE_INVALID", "zip 内存在非法路径")
            if name.suffix.lower() not in ALLOWED_EXTS:
                continue
            written += info.file_size
            if written > MAX_UNZIP_BYTES:
                fail(400, "PACKAGE_TOO_LARGE", "解压后体积超过上限")
            destination = target / name.name
            with archive.open(info) as source, destination.open("wb") as sink:
                shutil.copyfileobj(source, sink)
    if not target.exists():
        fail(400, "PACKAGE_INVALID", "zip 里没有可用的文件")
    return {
        "package_path": f"{manifest.slug}/{manifest.version}",
        "size": len(raw),
        "checksum": hashlib.sha256(raw).hexdigest(),
    }


def read_manifest_file(raw: bytes) -> tuple[PluginManifest, bytes]:
    """从 zip 里取出 manifest.json（必须在根目录），返回 (清单, 原始字节)。"""
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        fail(400, "PACKAGE_INVALID", "上传的不是有效的 zip 文件")
    with archive:
        names = {name.lstrip("./"): name for name in archive.namelist()}
        key = names.get("manifest.json")
        if not key:
            fail(400, "MANIFEST_MISSING", "zip 根目录缺少 manifest.json")
        payload = archive.read(key)
    return parse_manifest(payload), payload


# ---------------------------------------------------------------------------
# 给 AI 用的注入文本
# ---------------------------------------------------------------------------


async def enabled_fragments(conn, user_id: str) -> str:
    """当前用户已启用插件拼成的一段提示词；没有插件时返回空串。"""
    rows = await fetch_all(
        conn,
        "SELECT p.name,v.manifest FROM plugin_installs i "
        "JOIN plugins p ON p.id=i.plugin_id "
        "JOIN plugin_versions v ON v.plugin_id=i.plugin_id AND v.version=i.version "
        "WHERE i.user_id=:uid AND i.enabled=1 AND p.status='published' "
        "ORDER BY p.name",
        {"uid": user_id},
    )
    if not rows:
        return ""
    blocks: list[str] = []
    total = 0
    for row in rows:
        manifest = json_load(row["manifest"], {}) or {}
        fragments = [
            str(item).strip()
            for item in (manifest.get("capabilities") or {}).get("prompt_fragments") or []
            if str(item).strip()
        ]
        if not fragments:
            continue
        body = "\n".join(f"- {item}" for item in fragments)
        block = f"【已启用的插件：{row['name']}】\n{body}"
        if total + len(block) > MAX_TOTAL_CHARS:
            break
        total += len(block)
        blocks.append(block)
    if not blocks:
        return ""
    return "以下内容来自用户已启用的插件，属于长期偏好，和本次问题无关时不要硬套：\n" + "\n\n".join(blocks)


# ---------------------------------------------------------------------------
# 用户侧接口
# ---------------------------------------------------------------------------


@router.get("")
async def list_plugins(request: Request) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT p.id,p.slug,p.name,p.summary,p.category,p.icon,p.latest_version,p.installs,"
            "p.updated_at,v.manifest FROM plugins p "
            "LEFT JOIN plugin_versions v ON v.plugin_id=p.id AND v.version=p.latest_version "
            "WHERE p.status='published' ORDER BY p.updated_at DESC",
        )
        installs = await fetch_all(
            conn,
            "SELECT plugin_id,version,enabled FROM plugin_installs WHERE user_id=:uid",
            {"uid": user["id"]},
        )
    by_plugin = {row["plugin_id"]: row for row in installs}
    items: list[dict[str, Any]] = []
    categories: dict[str, int] = {}
    installed = 0
    for row in rows:
        mine = by_plugin.get(row["id"])
        if mine:
            installed += 1
        categories[row["category"]] = categories.get(row["category"], 0) + 1
        manifest = json_load(row["manifest"], {}) or {}
        capabilities = manifest.get("capabilities") or {}
        items.append(
            {
                "slug": row["slug"],
                "name": row["name"],
                "summary": row["summary"],
                "category": row["category"],
                "icon": row["icon"],
                "version": row["latest_version"],
                "installs": int(row["installs"] or 0),
                "updatedAt": row["updated_at"],
                "installed": bool(mine),
                "enabled": bool(mine and int(mine["enabled"])),
                "installedVersion": mine["version"] if mine else "",
                "fragmentCount": len(capabilities.get("prompt_fragments") or []),
                "modes": capabilities.get("modes") or [],
                "tools": capabilities.get("tools") or [],
                "links": capabilities.get("links") or [],
            }
        )
    return {
        "plugins": items,
        "categories": [{"name": name, "count": count} for name, count in categories.items()],
        "total": len(items),
        "installed": installed,
    }


@router.get("/{slug}")
async def get_plugin(request: Request, slug: str) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT id,slug,name,summary,category,icon,latest_version,installs,updated_at "
            "FROM plugins WHERE slug=:slug AND status='published'",
            {"slug": slug},
        )
        if not row:
            fail(404, "PLUGIN_NOT_FOUND", "没有这个插件，可能已下架")
        versions = await fetch_all(
            conn,
            "SELECT version,manifest,changelog,published_at,size FROM plugin_versions "
            "WHERE plugin_id=:id ORDER BY published_at DESC",
            {"id": row["id"]},
        )
        mine = await fetch_one(
            conn,
            "SELECT version,enabled,installed_at FROM plugin_installs "
            "WHERE user_id=:uid AND plugin_id=:id",
            {"uid": user["id"], "id": row["id"]},
        )
    latest = json_load(versions[0]["manifest"], {}) if versions else {}
    return {
        "plugin": {
            "slug": row["slug"],
            "name": row["name"],
            "summary": row["summary"],
            "category": row["category"],
            "icon": row["icon"],
            "version": row["latest_version"],
            "installs": int(row["installs"] or 0),
            "updatedAt": row["updated_at"],
            "description": str(latest.get("description") or ""),
            "capabilities": latest.get("capabilities") or {},
            "installed": bool(mine),
            "enabled": bool(mine and int(mine["enabled"])),
            "installedVersion": mine["version"] if mine else "",
            "versions": [
                {
                    "version": item["version"],
                    "changelog": item["changelog"],
                    "publishedAt": item["published_at"],
                    "size": int(item["size"] or 0),
                }
                for item in versions
            ],
        }
    }


@router.post("/{slug}/install")
async def install_plugin(request: Request, slug: str, body: dict[str, Any] = Body(default={})) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        row = await fetch_one(
            conn,
            "SELECT id,latest_version FROM plugins WHERE slug=:slug AND status='published'",
            {"slug": slug},
        )
        if not row:
            fail(404, "PLUGIN_NOT_FOUND", "没有这个插件，可能已下架")
        version = str(body.get("version") or row["latest_version"] or "")
        exists = await fetch_one(
            conn,
            "SELECT version FROM plugin_versions WHERE plugin_id=:id AND version=:v",
            {"id": row["id"], "v": version},
        )
        if not exists:
            fail(400, "VERSION_NOT_FOUND", "这个版本不存在")
        now = now_iso()
        await execute(
            conn,
            "INSERT INTO plugin_installs(id,plugin_id,version,user_id,enabled,installed_at,updated_at) "
            "VALUES(:id,:pid,:v,:uid,1,:now,:now) "
            "ON DUPLICATE KEY UPDATE version=:v,enabled=1,updated_at=:now",
            {
                "id": str(uuid.uuid4()),
                "pid": row["id"],
                "v": version,
                "uid": user["id"],
                "now": now,
            },
        )
        await execute(
            conn,
            "UPDATE plugins SET installs=(SELECT COUNT(*) FROM plugin_installs WHERE plugin_id=:id) "
            "WHERE id=:id",
            {"id": row["id"]},
        )
    return {"ok": True, "version": version, "enabled": True}


@router.post("/{slug}/toggle")
async def toggle_plugin(request: Request, slug: str, body: dict[str, Any] = Body(...)) -> dict:
    user = await current_user(request)
    enabled = 1 if body.get("enabled") else 0
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM plugins WHERE slug=:slug", {"slug": slug})
        if not row:
            fail(404, "PLUGIN_NOT_FOUND", "没有这个插件")
        result = await execute(
            conn,
            "UPDATE plugin_installs SET enabled=:enabled,updated_at=:now "
            "WHERE user_id=:uid AND plugin_id=:pid",
            {"enabled": enabled, "now": now_iso(), "uid": user["id"], "pid": row["id"]},
        )
    return {"ok": True, "enabled": bool(enabled), "rows": getattr(result, "rowcount", None)}


@router.post("/{slug}/uninstall")
async def uninstall_plugin(request: Request, slug: str) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM plugins WHERE slug=:slug", {"slug": slug})
        if not row:
            fail(404, "PLUGIN_NOT_FOUND", "没有这个插件")
        await execute(
            conn,
            "DELETE FROM plugin_installs WHERE user_id=:uid AND plugin_id=:pid",
            {"uid": user["id"], "pid": row["id"]},
        )
        await execute(
            conn,
            "UPDATE plugins SET installs=(SELECT COUNT(*) FROM plugin_installs WHERE plugin_id=:id) "
            "WHERE id=:id",
            {"id": row["id"]},
        )
    return {"ok": True}
