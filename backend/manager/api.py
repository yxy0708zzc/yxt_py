"""平台管理员接口（/api/manage/**）。

当前只做「登录 / 退出 / 我是谁 / 概览」四件事，
账号管理、组织管理、审核中心、系统设置等按计划逐步补进来。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends, Request, Response

from backend.core.config import settings
from backend.core.db import db, execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import validate_origin
from backend.core.util import json_load
from backend.manager import platform_auth
from backend.services import accounts

router = APIRouter(prefix="/api/manage", tags=["manage"])


@router.get("/status")
async def status() -> dict:
    return {"configured": platform_auth.is_configured()}


@router.post("/login")
async def login(
    request: Request, response: Response, body: dict[str, Any] = Body(...)
) -> dict:
    validate_origin(request)
    username = str(body.get("username") or "")
    password = str(body.get("password") or "")
    if not platform_auth.is_configured():
        fail(503, "PLATFORM_ADMIN_NOT_CONFIGURED", "尚未配置平台管理员账号")
    if not platform_auth.verify_credentials(username, password):
        fail(401, "INVALID_CREDENTIALS", "管理员账号或密码不正确")
    platform_auth.issue_cookie(response, request, username.strip())
    return {"user": {"username": username.strip(), "role": "platform_admin"}}


@router.post("/logout")
async def logout(response: Response) -> dict:
    platform_auth.clear_cookie(response)
    return {"ok": True}


@router.get("/me")
async def me(identity: str = Depends(platform_auth.require_platform_admin)) -> dict:
    return {"user": {"username": identity, "role": "platform_admin"}}


@router.get("/overview")
async def overview(identity: str = Depends(platform_auth.require_platform_admin)) -> dict:
    async with db.connect() as conn:
        users = await fetch_one(conn, "SELECT COUNT(*) AS c FROM users")
        orgs = await fetch_one(conn, "SELECT COUNT(*) AS c FROM org_units WHERE parent_id IS NULL")
        conversations = await fetch_one(conn, "SELECT COUNT(*) AS c FROM chat_conversations")
        documents = await fetch_one(conn, "SELECT COUNT(*) AS c FROM chat_documents")
        pending = await fetch_all(
            conn,
            "SELECT 'application' AS kind, COUNT(*) AS c FROM applications WHERE status='pending' "
            "UNION ALL SELECT 'qualification', COUNT(*) FROM qualification_requests "
            "WHERE status='pending' "
            "UNION ALL SELECT 'case', COUNT(*) FROM local_cases WHERE status='pending'",
        )
    return {
        "operator": identity,
        "counts": {
            "users": int(users["c"]) if users else 0,
            "organizations": int(orgs["c"]) if orgs else 0,
            "conversations": int(conversations["c"]) if conversations else 0,
            "documents": int(documents["c"]) if documents else 0,
        },
        "pending": {row["kind"]: int(row["c"]) for row in pending},
        "settings": {
            "model": settings.yxt_ai_model,
            "concurrency": settings.yxt_chat_concurrency,
        },
    }


# ---------------------------------------------------------------- 组织管理


@router.get("/organizations")
async def organizations(
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT o.id,o.name,o.created_at,"
            "(SELECT COUNT(*) FROM org_memberships m WHERE m.org_id=o.id) AS members,"
            "(SELECT COUNT(*) FROM org_units u "
            " WHERE u.org_id=o.id AND u.parent_id IS NOT NULL) AS units,"
            "(SELECT u.username FROM org_memberships m JOIN users u ON u.id=m.user_id "
            " WHERE m.org_id=o.id AND m.role='admin' ORDER BY m.created_at LIMIT 1) "
            "AS admin_username "
            "FROM org_units o WHERE o.parent_id IS NULL ORDER BY o.created_at",
        )
    return {
        "organizations": [
            {
                "id": row["id"],
                "name": row["name"],
                "createdAt": row["created_at"],
                "members": int(row["members"] or 0),
                "units": int(row["units"] or 0),
                "adminUsername": row["admin_username"] or "",
            }
            for row in rows
        ]
    }


@router.post("/organizations")
async def create_organization(
    request: Request,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    """建组织的同时创建该组织的管理员账号（正式账号，不走审批）。"""
    validate_origin(request)
    async with db.connect() as conn:
        return await accounts.create_organization(
            conn,
            name=str(body.get("name") or ""),
            admin_username=str(body.get("adminUsername") or ""),
            admin_password=str(body.get("adminPassword") or ""),
            admin_name=str(body.get("adminName") or ""),
        )


# ---------------------------------------------------------------- 使用申请（开户）


@router.get("/applications")
async def applications(
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    """待审与已审的使用申请。密码哈希不会返回给前端。"""
    async with db.connect() as conn:
        rows = await fetch_all(
            conn, "SELECT * FROM applications ORDER BY created_at DESC LIMIT 200"
        )
    return {"applications": [accounts.application_view(row) for row in rows]}


@router.post("/applications/{application_id}/review")
async def review_application(
    request: Request,
    application_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    """审批使用申请：通过则用申请人自填的密码建号（不加入任何组织），拒绝则记录原因。"""
    validate_origin(request)
    approved = bool(body.get("approved"))
    async with db.connect() as conn:
        row = await fetch_one(
            conn, "SELECT * FROM applications WHERE id=:id", {"id": application_id}
        )
        if not row:
            fail(404, "APPLICATION_NOT_FOUND", "申请不存在")
        if not approved:
            await execute(
                conn,
                "UPDATE applications SET status='rejected',reason=:reason WHERE id=:id",
                {"reason": str(body.get("reason") or "")[:255], "id": application_id},
            )
            await conn.commit()
            return {"ok": True, "status": "rejected"}
        if row["status"] == "approved":
            fail(409, "ALREADY_APPROVED", "该申请已经通过，无需重复审核")
        info = accounts.application_view(row)
        password_hash = (json_load(row["payload"], {}) or {}).get("passwordHash")
        if not password_hash:
            fail(400, "NO_PASSWORD", "该申请未设置初始密码，请让申请人重新提交")
        username = str(body.get("username") or info.get("name") or "").strip()
        if not username:
            fail(400, "USERNAME_REQUIRED", "请填写登录名")
        user_id = await accounts.create_user(
            conn, username=username, password_hash=password_hash, kind="member"
        )
        await accounts.save_profile(
            conn,
            user_id,
            {
                "name": info.get("name") or username,
                "phone": info.get("phone") or "",
                "email": info.get("email") or "",
            },
        )
        await execute(
            conn,
            "UPDATE applications SET status='approved',user_id=:uid WHERE id=:id",
            {"uid": user_id, "id": application_id},
        )
        await conn.commit()
        return {"ok": True, "status": "approved", "userId": user_id, "username": username}
