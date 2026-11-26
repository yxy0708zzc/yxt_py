"""平台管理员身份：.env 凭据 + 签名 Cookie（不写数据库）。

设计要点：
- 账号密码只存在于环境变量，库里查不到这个账号，也不占 users 表；
- Cookie 用 itsdangerous 签名，密钥由凭据派生，改密码即旧会话全部失效；
- 与普通用户会话（yxt_session）互不干扰，可以同时登录。
"""

from __future__ import annotations

import hashlib
import hmac
import logging

from fastapi import Request, Response
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from backend.core.config import settings
from backend.core.errors import fail

COOKIE_NAME = "yxt_platform"
MAX_AGE_SECONDS = 8 * 3600
logger = logging.getLogger("yxt.manager")


def _configured() -> tuple[str, str]:
    return (
        (settings.yxt_platform_admin_username or "").strip(),
        settings.yxt_platform_admin_password or "",
    )


def is_configured() -> bool:
    username, password = _configured()
    return bool(username) and len(password) >= 6


def _serializer() -> URLSafeTimedSerializer:
    username, password = _configured()
    secret = hashlib.sha256(f"{username}\0{password}".encode("utf-8")).digest()
    return URLSafeTimedSerializer(secret, salt="yxt-platform-admin")


def verify_credentials(username: str, password: str) -> bool:
    expected_user, expected_password = _configured()
    if not expected_user or not expected_password:
        return False
    return hmac.compare_digest(username.strip(), expected_user) and hmac.compare_digest(
        password, expected_password
    )


def issue_cookie(response: Response, request: Request, username: str) -> None:
    token = _serializer().dumps({"u": username})
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=MAX_AGE_SECONDS,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


def clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE_NAME, path="/")


def read_identity(request: Request) -> str | None:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        return None
    try:
        data = _serializer().loads(token, max_age=MAX_AGE_SECONDS)
    except (SignatureExpired, BadSignature):
        return None
    username = str(data.get("u") or "")
    expected, _ = _configured()
    return username if username and username == expected else None


async def require_platform_admin(request: Request) -> str:
    """FastAPI 依赖：不是平台管理员就 401/403。"""
    if not is_configured():
        fail(503, "PLATFORM_ADMIN_NOT_CONFIGURED", "尚未配置平台管理员账号")
    identity = read_identity(request)
    if not identity:
        fail(401, "PLATFORM_LOGIN_REQUIRED", "请先以平台管理员身份登录")
    return identity
