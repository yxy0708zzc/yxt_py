"""安全与鉴权：argon2id 密码 + 服务端会话 + 来源校验。

- 密码：argon2id，与 Node 版存储的哈希可直接互认（同一个 argon2 标准）。
- 会话：Cookie 里放随机 token，服务端只存 sha256，泄库也拿不到可用 token。
- 校验：写操作检查 Origin/Host（含 loopback 代理场景）。
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import db, execute, fetch_one
from backend.core.errors import fail
from backend.core.util import json_load, now_iso

COOKIE_NAME = "yxt_session"
_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(stored: str | None, password: str) -> bool:
    if not stored or not password:
        return False
    try:
        return _hasher.verify(stored, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError, ValueError):
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


async def create_session(conn: AsyncConnection, user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    created = datetime.now(timezone.utc)
    expires = created + timedelta(days=max(1, settings.yxt_session_days))
    await execute(conn, "DELETE FROM sessions WHERE expires_at <= :now", {"now": now_iso()})
    await execute(
        conn,
        "INSERT INTO sessions(token_hash,user_id,created_at,expires_at) "
        "VALUES(:hash,:uid,:created,:expires)",
        {"hash": _token_hash(token), "uid": user_id, "created": _iso(created), "expires": _iso(expires)},
    )
    return token


async def destroy_session(conn: AsyncConnection, token: str) -> None:
    await execute(conn, "DELETE FROM sessions WHERE token_hash=:hash", {"hash": _token_hash(token)})


async def destroy_user_sessions(conn: AsyncConnection, user_id: str) -> None:
    await execute(conn, "DELETE FROM sessions WHERE user_id=:uid", {"uid": user_id})


async def _user_by_token(token: str) -> dict | None:
    async with db.connect() as conn:
        return await fetch_one(
            conn,
            "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id "
            "WHERE s.token_hash=:hash AND s.expires_at > :now",
            {"hash": _token_hash(token), "now": now_iso()},
        )


async def current_user(request: Request) -> dict:
    """FastAPI 依赖：拿不到有效会话就 401。"""
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        fail(401, "UNAUTHORIZED", "请先登录")
    user = await _user_by_token(token)
    if not user:
        fail(401, "UNAUTHORIZED", "登录已过期，请重新登录")
    if not int(user.get("is_enabled") or 0):
        fail(403, "ACCOUNT_DISABLED", "该账号已被停用")
    return user


async def optional_user(request: Request) -> dict | None:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        return None
    user = await _user_by_token(token)
    if user and int(user.get("is_enabled") or 0):
        return user
    return None


def user_view(row: dict) -> dict:
    """数据库行 → 前端 AuthUser（字段名与 types/cases.ts 一致）。"""
    return {
        "id": row["id"],
        "username": row["username"],
        "role": row.get("role") or "user",
        "kind": row.get("kind") or "member",
        "qualification": row.get("qualification") or "unverified",
        "communityId": row.get("community_id"),
        "isSuperAdmin": bool(int(row.get("is_super_admin") or 0)),
        "isEnabled": bool(int(row.get("is_enabled") or 0)),
        "permissions": json_load(row.get("permissions"), []) or [],
    }


def require_permission(user: dict, permission: str) -> None:
    if bool(int(user.get("is_super_admin") or 0)):
        return
    if permission in (json_load(user.get("permissions"), []) or []):
        return
    fail(403, "FORBIDDEN", "没有该操作的权限")


# ---------------------------------------------------------------- 登录失败锁定


def lock_remaining_seconds(user: dict) -> int:
    """返回账号剩余锁定秒数；0 表示未锁定。"""
    until = str(user.get("locked_until") or "")
    if not until:
        return 0
    try:
        deadline = datetime.fromisoformat(until.replace("Z", "+00:00"))
    except ValueError:
        return 0
    remaining = int((deadline - datetime.now(timezone.utc)).total_seconds())
    return max(0, remaining)


async def register_login_failure(conn: AsyncConnection, user: dict) -> int:
    """记一次失败；达到上限则锁定，返回剩余锁定秒数（0 = 尚未锁定）。"""
    attempts = int(user.get("failed_attempts") or 0) + 1
    now = datetime.now(timezone.utc)
    if attempts >= max(1, settings.yxt_login_max_attempts):
        minutes = max(1, settings.yxt_login_lock_minutes)
        until = _iso(now + timedelta(minutes=minutes))
        await execute(
            conn,
            "UPDATE users SET failed_attempts=0,locked_until=:until,updated_at=:now WHERE id=:id",
            {"until": until, "now": _iso(now), "id": user["id"]},
        )
        return minutes * 60
    await execute(
        conn,
        "UPDATE users SET failed_attempts=:count,updated_at=:now WHERE id=:id",
        {"count": attempts, "now": _iso(now), "id": user["id"]},
    )
    return 0


async def clear_login_failures(conn: AsyncConnection, user_id: str) -> None:
    await execute(
        conn,
        "UPDATE users SET failed_attempts=0,locked_until='' WHERE id=:id",
        {"id": user_id},
    )


_LOOPBACK = {"localhost", "127.0.0.1", "::1", "[::1]"}


def validate_origin(request: Request) -> None:
    """写操作来源校验：同源放行，本地回环放行，其余拒绝。"""
    origin = request.headers.get("origin")
    if not origin:
        return
    host = (request.headers.get("host") or "").split(":")[0]
    parsed = urlparse(origin)
    origin_host = (parsed.hostname or "").strip("[]")
    if origin_host == host or origin_host in _LOOPBACK:
        return
    fail(403, "INVALID_ORIGIN", "请求来源不被允许")
