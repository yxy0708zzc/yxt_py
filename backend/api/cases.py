"""案例接口。

两个库互不干扰：
- `local_cases` 大库：只由 `ops/import_cases.py` 写入，公开列表、案例详情、AI 检索只读它；
- `user_cases` 上传库：用户自己提交的案例，只在「我的案例」里可见，不参与 AI。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from backend.core.db import db, execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import current_user, require_permission, validate_origin
from backend.core.util import json_dump, json_load, new_id, now_iso

router = APIRouter(prefix="/api/local-auth", tags=["cases"])


def _view(row: dict) -> dict:
    payload = json_load(row["payload"], {}) or {}
    payload.setdefault("id", row["id"])
    payload["status"] = row["status"]
    payload.setdefault("created_at", row["created_at"])
    payload["updated_at"] = row["updated_at"]
    # 大库有 source 列，上传库没有；统一放到 payload 里供前端展示
    if row.get("source"):
        payload["source"] = row["source"]
    return payload


@router.get("/cases/mine")
async def my_cases(request: Request) -> dict:
    """上传库：只返回当前用户提交的案例。"""
    user = await current_user(request)
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT * FROM user_cases WHERE user_id=:uid ORDER BY updated_at DESC",
            {"uid": user["id"]},
        )
    return {"cases": [_view(row) for row in rows]}


@router.get("/cases/public")
async def public_cases() -> dict:
    """公开案例：不需要登录（栏目对访客开放），只返回已审核内容。"""
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT * FROM local_cases WHERE status='approved' ORDER BY updated_at DESC LIMIT 200",
        )
    return {"cases": [_view(row) for row in rows]}


@router.post("/cases")
async def submit_case(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    if (user.get("qualification") or "unverified") != "approved":
        fail(403, "QUALIFICATION_REQUIRED", "上传案例需管理员资质核验通过")
    case_id = str(body.get("id") or "").strip() or new_id()
    title = str(body.get("title") or "").strip()
    if not title:
        fail(400, "INVALID_CASE", "请填写案例标题")
    payload = {key: value for key, value in body.items() if key not in ("status",)}
    payload["id"] = case_id
    stamp = now_iso()
    async with db.connect() as conn:
        existing = await fetch_one(
            conn,
            "SELECT user_id FROM user_cases WHERE id=:id",
            {"id": case_id},
        )
        if existing and existing["user_id"] != user["id"]:
            fail(403, "FORBIDDEN", "不能修改他人的案例")
        if existing:
            await execute(
                conn,
                "UPDATE user_cases SET payload=:json,status='pending',updated_at=:now WHERE id=:id",
                {"json": json_dump(payload), "now": stamp, "id": case_id},
            )
        else:
            await execute(
                conn,
                "INSERT INTO user_cases(id,user_id,payload,status,created_at,updated_at) "
                "VALUES(:id,:uid,:json,'pending',:now,:now)",
                {"id": case_id, "uid": user["id"], "json": json_dump(payload), "now": stamp},
            )
    return {"id": case_id, "status": "pending"}


@router.get("/admin/cases")
async def admin_cases(request: Request) -> dict:
    """大库总览（含来源），供管理端查看导入结果。"""
    user = await current_user(request)
    require_permission(user, "reviewCases")
    async with db.connect() as conn:
        rows = await fetch_all(
            conn, "SELECT * FROM local_cases ORDER BY updated_at DESC LIMIT 200"
        )
    return {"cases": [_view(row) for row in rows]}

