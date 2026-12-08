"""账号接口（对应 Node 版 /api/local-auth/*）。

只做三件事：解析请求 → 调 services → 返回。业务规则全在 services/accounts.py。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import db, execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import (
    COOKIE_NAME,
    clear_login_failures,
    create_session,
    current_user,
    destroy_session,
    destroy_user_sessions,
    hash_password,
    lock_remaining_seconds,
    optional_user,
    register_login_failure,
    require_permission,
    user_view,
    validate_origin,
    verify_password,
)
from backend.core.util import json_dump, json_load, new_id, now_iso
from backend.services import accounts

router = APIRouter(prefix="/api/local-auth", tags=["auth"])


async def _conn():
    # 注意：FastAPI 在响应发出之后才执行 yield 依赖的收尾，
    # 所以写接口必须在 return 前显式 conn.commit()，否则「登录成功后立刻请求」
    # 这类场景会读不到刚写入的会话（表现为随机 401）。
    async with db.connect() as conn:
        yield conn


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    secure = request.url.scheme == "https" or request.headers.get(
        "x-forwarded-proto"
    ) == "https"
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=7 * 24 * 3600,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


# ---------------------------------------------------------------- 登录 / 会话


@router.post("/login")
async def login(
    request: Request, response: Response, body: dict[str, Any], conn: AsyncConnection = Depends(_conn)
) -> dict:
    validate_origin(request)
    username = str(body.get("username") or "").strip()
    password = str(body.get("password") or "")
    if not username or not password:
        fail(400, "INVALID_CREDENTIALS", "请输入登录名和密码")
    user = await accounts.find_by_username(conn, username)
    if not user:
        fail(401, "INVALID_CREDENTIALS", "登录名或密码不正确")
    remaining = lock_remaining_seconds(user)
    if remaining > 0:
        minutes = max(1, (remaining + 59) // 60)
        fail(423, "ACCOUNT_LOCKED", f"密码错误次数过多，账号已锁定，请 {minutes} 分钟后再试")
    if not verify_password(user.get("password_hash"), password):
        locked = await register_login_failure(conn, user)
        await conn.commit()
        if locked:
            fail(
                423,
                "ACCOUNT_LOCKED",
                f"密码错误次数过多，账号已锁定 {max(1, settings.yxt_login_lock_minutes)} 分钟",
            )
        fail(401, "INVALID_CREDENTIALS", "登录名或密码不正确")
    if not int(user.get("is_enabled") or 0):
        fail(403, "ACCOUNT_DISABLED", "该账号已被停用，请联系管理员")
    await clear_login_failures(conn, user["id"])
    token = await create_session(conn, user["id"])

    _set_session_cookie(response, request, token)
    await conn.commit()
    return {"user": user_view(user)}


@router.post("/logout")
async def logout(
    request: Request, response: Response, conn: AsyncConnection = Depends(_conn)
) -> dict:
    token = request.cookies.get(COOKIE_NAME)
    if token:
        await destroy_session(conn, token)
    response.delete_cookie(COOKIE_NAME, path="/")
    await conn.commit()
    return {"ok": True}


@router.get("/me")
async def me(user: dict | None = Depends(optional_user)) -> dict:
    return {"user": user_view(user) if user else None}


@router.get("/health")
async def health(conn: AsyncConnection = Depends(_conn)) -> dict:
    row = await fetch_one(conn, "SELECT COUNT(*) AS count FROM users")
    return {"ready": True, "accounts": int(row["count"]) if row else 0}


# ---------------------------------------------------------------- 个人信息


@router.get("/profile")
async def read_profile(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    return {"profile": await accounts.get_profile(conn, user["id"])}


@router.post("/profile")
async def write_profile(
    request: Request,
    body: dict[str, Any],
    user: dict = Depends(current_user),
    conn: AsyncConnection = Depends(_conn),
) -> dict:
    validate_origin(request)
    profile = await accounts.save_profile(conn, user["id"], body)
    await conn.commit()
    return {"profile": profile}


@router.post("/password")
async def change_password(
    request: Request,
    body: dict[str, Any],
    response: Response,
    user: dict = Depends(current_user),
    conn: AsyncConnection = Depends(_conn),
) -> dict:
    validate_origin(request)
    old = str(body.get("oldPassword") or body.get("currentPassword") or "")
    new = str(body.get("newPassword") or "")
    if not verify_password(user.get("password_hash"), old):
        fail(400, "INVALID_PASSWORD", "原密码不正确")
    await accounts.set_password(conn, user["id"], new)
    # 改密后其他设备全部失效，当前这次重新发一个会话
    await destroy_user_sessions(conn, user["id"])
    token = await create_session(conn, user["id"])
    _set_session_cookie(response, request, token)
    await conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------- 组织


@router.get("/org/tree")
async def org_tree(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    return await accounts.org_tree(conn, user["id"])


# ---------------------------------------------------------------- 申请使用


@router.post("/applications")
async def submit_application(
    request: Request, body: dict[str, Any], conn: AsyncConnection = Depends(_conn)
) -> dict:
    validate_origin(request)
    name = str(body.get("name") or "").strip()
    if not name:
        fail(400, "INVALID_APPLICATION", "请填写姓名")
    password = str(body.get("password") or "")
    if len(password) < 6:
        fail(400, "WEAK_PASSWORD", "初始密码至少 6 位")
    payload = {
        key: str(body.get(key) or "").strip()[:200]
        for key in ("name", "organization", "phone", "email", "message")
    }
    # 只存 argon2 哈希：审批建号时直接用，明文密码全程不落库
    payload["passwordHash"] = hash_password(password)
    application_id = new_id()
    await execute(
        conn,
        "INSERT INTO applications(id,user_id,payload,status,created_at) "
        "VALUES(:id,NULL,:json,'pending',:now)",
        {"id": application_id, "json": json_dump(payload), "now": now_iso()},
    )
    await conn.commit()
    return {"id": application_id, "status": "pending"}


@router.get("/applications")
async def list_applications(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    require_permission(user, "reviewApplications")
    rows = await fetch_all(
        conn, "SELECT * FROM applications ORDER BY created_at DESC LIMIT 200"
    )
    return {
        "applications": [accounts.application_view(row) for row in rows]
    }


@router.post("/applications/{application_id}/review")
async def review_application(
    request: Request,
    application_id: str,
    body: dict[str, Any],
    user: dict = Depends(current_user),
    conn: AsyncConnection = Depends(_conn),
) -> dict:
    validate_origin(request)
    require_permission(user, "reviewApplications")
    approved = bool(body.get("approved"))
    row = await fetch_one(
        conn, "SELECT * FROM applications WHERE id=:id", {"id": application_id}
    )
    if not row:
        fail(404, "APPLICATION_NOT_FOUND", "申请不存在")
    if approved:
        info = accounts.application_view(row)
        password_hash = (json_load(row["payload"], {}) or {}).get("passwordHash")
        if not password_hash:
            fail(400, "NO_PASSWORD", "该申请未设置初始密码，请让申请人重新提交")
        username = str(body.get("username") or info.get("email") or info.get("name") or "").strip()
        if not username:
            fail(400, "USERNAME_REQUIRED", "请提供新账号的登录名")
        user_id = await accounts.create_user(
            conn, username=username, password_hash=password_hash, kind="member"
        )
        await accounts.save_profile(
            conn,
            user_id,
            {
                "name": info.get("name"),
                "phone": info.get("phone"),
                "email": info.get("email"),
            },
        )
        await execute(
            conn,
            "UPDATE applications SET status='approved',user_id=:uid WHERE id=:id",
            {"uid": user_id, "id": application_id},
        )
        await conn.commit()
        return {"ok": True, "userId": user_id, "username": username}
    await execute(
        conn,
        "UPDATE applications SET status='rejected',reason=:reason WHERE id=:id",
        {"reason": str(body.get("reason") or "")[:255], "id": application_id},
    )
    await conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------- 资质


@router.get("/qualification/me")
async def qualification_me(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    rows = await fetch_all(
        conn,
        "SELECT * FROM qualification_requests WHERE user_id=:id ORDER BY created_at DESC",
        {"id": user["id"]},
    )
    return {
        "qualification": user.get("qualification") or "unverified",
        "communityId": user.get("community_id"),
        "requests": [
            {
                "id": row["id"],
                "status": row["status"],
                "reason": row.get("reason"),
                "created_at": row["created_at"],
                "reviewed_at": row.get("reviewed_at"),
                "information": json_load(row["payload"], {}),
            }
            for row in rows
        ],
    }


@router.get("/qualification/communities")
async def qualification_communities(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    rows = await fetch_all(
        conn,
        "SELECT id,name FROM org_units WHERE parent_id IS NULL ORDER BY name",
    )
    return {"communities": rows}


@router.post("/qualification/apply")
async def qualification_apply(
    request: Request,
    body: dict[str, Any],
    user: dict = Depends(current_user),
    conn: AsyncConnection = Depends(_conn),
) -> dict:
    validate_origin(request)
    information = body.get("information") if isinstance(body.get("information"), dict) else body
    request_id = new_id()
    await execute(
        conn,
        "INSERT INTO qualification_requests(id,user_id,payload,status,created_at) "
        "VALUES(:id,:uid,:json,'pending',:now)",
        {"id": request_id, "uid": user["id"], "json": json_dump(information), "now": now_iso()},
    )
    await execute(
        conn,
        "UPDATE users SET qualification='pending',community_id=:community,updated_at=:now "
        "WHERE id=:id",
        {
            "community": str(body.get("communityId") or "") or None,
            "now": now_iso(),
            "id": user["id"],
        },
    )
    await conn.commit()
    return {"id": request_id, "status": "pending"}


@router.get("/admin/qualifications")
async def admin_qualifications(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    require_permission(user, "reviewQualifications")
    rows = await fetch_all(
        conn,
        "SELECT q.*,u.username FROM qualification_requests q "
        "JOIN users u ON u.id=q.user_id ORDER BY q.created_at DESC LIMIT 200",
    )
    return {
        "requests": [
            {
                "id": row["id"],
                "userId": row["user_id"],
                "username": row["username"],
                "status": row["status"],
                "reason": row.get("reason"),
                "created_at": row["created_at"],
                "reviewed_at": row.get("reviewed_at"),
                "information": json_load(row["payload"], {}),
            }
            for row in rows
        ]
    }


@router.post("/admin/qualifications/{request_id}/review")
async def admin_review_qualification(
    request: Request,
    request_id: str,
    body: dict[str, Any],
    user: dict = Depends(current_user),
    conn: AsyncConnection = Depends(_conn),
) -> dict:
    validate_origin(request)
    require_permission(user, "reviewQualifications")
    row = await fetch_one(
        conn, "SELECT * FROM qualification_requests WHERE id=:id", {"id": request_id}
    )
    if not row:
        fail(404, "REQUEST_NOT_FOUND", "资质申请不存在")
    approved = bool(body.get("approved"))
    status = "approved" if approved else "rejected"
    await execute(
        conn,
        "UPDATE qualification_requests SET status=:status,reason=:reason,reviewed_at=:now "
        "WHERE id=:id",
        {
            "status": status,
            "reason": str(body.get("reason") or "")[:255],
            "now": now_iso(),
            "id": request_id,
        },
    )
    await execute(
        conn,
        "UPDATE users SET qualification=:status,updated_at=:now WHERE id=:uid",
        {"status": status, "now": now_iso(), "uid": row["user_id"]},
    )
    await conn.commit()
    return {"ok": True, "status": status}


@router.get("/admin/archive/status")
async def admin_archive_status(
    user: dict = Depends(current_user), conn: AsyncConnection = Depends(_conn)
) -> dict:
    require_permission(user, "viewResearch")
    row = await fetch_one(conn, "SELECT COUNT(*) AS count FROM users")
    return {"ready": True, "accounts": int(row["count"]) if row else 0}


