"""平台管理员接口（/api/manage/**）。

当前只做「登录 / 退出 / 我是谁 / 概览」四件事，
账号管理、组织管理、审核中心、系统设置等按计划逐步补进来。
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, Response, UploadFile

from backend.api import plugins as plugin_market
from backend.core.config import settings
from backend.core.db import db, execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import destroy_user_sessions, validate_origin
from backend.core.util import json_dump, json_load, now_iso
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
            "UNION ALL SELECT 'case', COUNT(*) FROM user_cases WHERE status='pending'",
        )
        pending_total = await fetch_one(
            conn,
            "SELECT (SELECT COUNT(*) FROM applications WHERE status='pending') "
            "+ (SELECT COUNT(*) FROM qualification_requests WHERE status='pending') "
            "+ (SELECT COUNT(*) FROM user_cases WHERE status='pending') AS c",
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
        "pendingTotal": int(pending_total["c"]) if pending_total else 0,
        "settings": {
            "model": settings.yxt_ai_model,
            "concurrency": settings.yxt_chat_concurrency,
        },
    }


# ---------------------------------------------------------------- 概览趋势


# created_at 存的是 UTC ISO 串（…Z），折线图按东八区自然日聚合，避免跨零点错日。
_DAY_EXPR = (
    "DATE(DATE_ADD(STR_TO_DATE(SUBSTRING(created_at,1,19),"
    "'%Y-%m-%dT%H:%i:%s'), INTERVAL 8 HOUR))"
)


def _parse_day(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError:
        fail(400, "INVALID_DATE", "日期格式应为 YYYY-MM-DD")


async def _daily_series(
    conn: Any,
    table: str,
    start: str,
    end: str,
    *,
    distinct: bool = False,
) -> dict[str, int]:
    counted = "COUNT(DISTINCT user_id)" if distinct else "COUNT(*)"
    rows = await fetch_all(
        conn,
        f"SELECT {_DAY_EXPR} AS day, {counted} AS c FROM {table} "
        f"WHERE {_DAY_EXPR} BETWEEN :start AND :end GROUP BY day",
        {"start": start, "end": end},
    )
    return {str(row["day"]): int(row["c"]) for row in rows}


@router.get("/metrics")
async def metrics(
    from_: str = Query("", alias="from"),
    to: str = Query("", alias="to"),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    """按自然日汇总登录、消息、文档、新增账号等趋势，供概览折线图使用。"""
    today = datetime.now(timezone(timedelta(hours=8))).date()
    end = _parse_day(to) if to else today
    start = _parse_day(from_) if from_ else end - timedelta(days=13)
    if start > end:
        start, end = end, start
    if (end - start).days > 179:
        start = end - timedelta(days=179)
    days = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]
    async with db.connect() as conn:
        logins = await _daily_series(conn, "sessions", days[0], days[-1])
        active = await _daily_series(conn, "sessions", days[0], days[-1], distinct=True)
        messages = await _daily_series(conn, "chat_messages", days[0], days[-1])
        documents = await _daily_series(conn, "chat_documents", days[0], days[-1])
        new_users = await _daily_series(conn, "users", days[0], days[-1])
        cases = await _daily_series(conn, "user_cases", days[0], days[-1])
    series = {
        "logins": [logins.get(day, 0) for day in days],
        "activeUsers": [active.get(day, 0) for day in days],
        "messages": [messages.get(day, 0) for day in days],
        "documents": [documents.get(day, 0) for day in days],
        "newUsers": [new_users.get(day, 0) for day in days],
        "cases": [cases.get(day, 0) for day in days],
    }
    return {
        "from": days[0],
        "to": days[-1],
        "days": days,
        "series": series,
        "totals": {key: sum(values) for key, values in series.items()},
    }


@router.get("/organizations")
async def organizations(
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT o.id,o.name,o.created_at,"
            "(SELECT COUNT(*) FROM org_memberships m WHERE m.org_id=o.id) AS members,"
            "(SELECT COUNT(DISTINCT m.user_id) FROM org_memberships m "
            " WHERE m.org_id=o.id) AS accounts,"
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
                "accounts": int(row["accounts"] or 0),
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

# ---------------------------------------------------------------- 资质审核


@router.get("/qualifications")
async def qualifications(
    status: str = "all",
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    where = ""
    params: dict[str, Any] = {}
    if status in ("pending", "approved", "rejected"):
        where = "WHERE q.status=:status"
        params["status"] = status
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT q.*,u.username,u.qualification,u.community_id,c.name AS community_name "
            "FROM qualification_requests q JOIN users u ON u.id=q.user_id "
            "LEFT JOIN org_units c ON c.id=u.community_id "
            f"{where} ORDER BY q.created_at DESC LIMIT 200",
            params,
        )
    result = []
    for row in rows:
        information = json_load(row["payload"], {}) or {}
        result.append(
            {
                "id": row["id"],
                "userId": row["user_id"],
                "username": row["username"],
                "name": information.get("name") or row["username"],
                "status": row["status"],
                "reason": row.get("reason") or "",
                "createdAt": row["created_at"],
                "reviewedAt": row.get("reviewed_at") or "",
                "communityId": row.get("community_id") or "",
                "communityName": row.get("community_name") or "",
                "information": information,
            }
        )
    return {"qualifications": result}


@router.post("/qualifications/{request_id}/review")
async def review_qualification(
    request: Request,
    request_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    validate_origin(request)
    approved = bool(body.get("approved"))
    reason = str(body.get("reason") or "").strip()[:255]
    async with db.connect() as conn:
        row = await fetch_one(
            conn, "SELECT * FROM qualification_requests WHERE id=:id", {"id": request_id}
        )
        if not row:
            fail(404, "REQUEST_NOT_FOUND", "资质申请不存在")
        if row["status"] == "approved" and approved:
            fail(409, "ALREADY_APPROVED", "该申请已经通过")
        status = "approved" if approved else "rejected"
        stamp = now_iso()
        await execute(
            conn,
            "UPDATE qualification_requests SET status=:status,reason=:reason,reviewed_at=:now "
            "WHERE id=:id",
            {"status": status, "reason": reason, "now": stamp, "id": request_id},
        )
        params: dict[str, Any] = {"status": status, "now": stamp, "uid": row["user_id"]}
        sql = "UPDATE users SET qualification=:status,updated_at=:now"
        community_id = str(body.get("communityId") or "").strip()
        if approved and community_id:
            sql += ",community_id=:community"
            params["community"] = community_id
        sql += " WHERE id=:uid"
        await execute(conn, sql, params)
        if approved:
            await accounts.notify(
                conn,
                row["user_id"],
                "资质审核已通过",
                "你提交的社区工作资质材料已经审核通过，现在可以上传案例了。",
            )
        else:
            await accounts.notify(
                conn,
                row["user_id"],
                "资质审核未通过",
                f"资质核验未通过：{reason or '材料不完整，请补充后重新提交'}",
            )
        await conn.commit()
    return {"ok": True, "status": status}


# ---------------------------------------------------------------- 用户案例审核


def _user_case_view(row: dict) -> dict:
    payload = json_load(row["payload"], {}) or {}
    return {
        "id": row["id"],
        "userId": row["user_id"],
        "username": row.get("username") or "",
        "status": row["status"],
        "reason": payload.get("reject_reason") or "",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "payload": payload,
    }


@router.get("/cases")
async def user_cases(
    status: str = "pending",
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    where = ""
    params: dict[str, Any] = {}
    if status in ("pending", "approved", "rejected"):
        where = "WHERE c.status=:status"
        params["status"] = status
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT c.*,u.username FROM user_cases c JOIN users u ON u.id=c.user_id "
            f"{where} ORDER BY c.updated_at DESC LIMIT 200",
            params,
        )
    return {"cases": [_user_case_view(row) for row in rows]}


@router.post("/cases/{case_id}/review")
async def review_user_case(
    request: Request,
    case_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    validate_origin(request)
    approved = bool(body.get("approved"))
    reason = str(body.get("reason") or "").strip()[:255]
    async with db.connect() as conn:
        row = await fetch_one(
            conn, "SELECT * FROM user_cases WHERE id=:id", {"id": case_id}
        )
        if not row:
            fail(404, "CASE_NOT_FOUND", "案例不存在")
        payload = json_load(row["payload"], {}) or {}
        stamp = now_iso()
        if not approved:
            payload["reject_reason"] = reason or "未通过审核，请修改后重新提交"
            await execute(
                conn,
                "UPDATE user_cases SET payload=:json,status='rejected',updated_at=:now WHERE id=:id",
                {"json": json_dump(payload), "now": stamp, "id": case_id},
            )
            await accounts.notify(
                conn,
                row["user_id"],
                "案例审核未通过",
                f"《{payload.get('title') or '你的案例'}》未通过：{payload['reject_reason']}",
            )
            await conn.commit()
            return {"ok": True, "status": "rejected"}

        payload.pop("reject_reason", None)
        body_text = str(payload.get("body") or "").strip()
        excerpt = " ".join(body_text.replace("#", " ").replace("*", " ").split())
        benefit = str(payload.get("benefit") or "").strip()
        if not benefit and excerpt:
            benefit = excerpt[:120] + ("…" if len(excerpt) > 120 else "")
        payload.update(
            {
                "id": case_id,
                "title": str(payload.get("title") or "").strip() or "未命名案例",
                "created_at": payload.get("created_at") or row["created_at"],
                "updated_at": stamp,
                "tags": payload.get("tags") or [],
                "view_count": int(payload.get("view_count") or 0),
                "benefit": benefit,
                "summary_background": payload.get("summary_background") or benefit,
                "summary_approach": payload.get("summary_approach") or "",
                "summary_outcome": payload.get("summary_outcome") or "",
                "summary_reusable": payload.get("summary_reusable") or "",
            }
        )
        await execute(
            conn,
            "INSERT INTO local_cases(id,user_id,payload,source,status,created_at,updated_at) "
            "VALUES(:id,:uid,:json,'用户投稿','approved',:created,:now) "
            "ON DUPLICATE KEY UPDATE payload=VALUES(payload),source=VALUES(source),"
            "status='approved',updated_at=VALUES(updated_at)",
            {
                "id": case_id,
                "uid": row["user_id"],
                "json": json_dump(payload),
                "created": row["created_at"],
                "now": stamp,
            },
        )
        await execute(
            conn,
            "UPDATE user_cases SET payload=:json,status='approved',updated_at=:now WHERE id=:id",
            {"json": json_dump(payload), "now": stamp, "id": case_id},
        )
        await accounts.notify(
            conn,
            row["user_id"],
            "案例审核已通过",
            f"《{payload['title']}》已通过审核，已进入公共案例库。",
        )
        await conn.commit()
    return {"ok": True, "status": "approved"}


# ---------------------------------------------------------------- 用户管理


@router.get("/users")
async def list_users(
    q: str = "",
    status: str = "all",
    orgId: str = "",
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    clauses: list[str] = []
    params: dict[str, Any] = {}
    keyword = q.strip()
    if keyword:
        clauses.append("u.username LIKE :q")
        params["q"] = f"%{keyword}%"
    if status == "enabled":
        clauses.append("u.is_enabled=1")
    elif status == "disabled":
        clauses.append("u.is_enabled=0")
    organization = orgId.strip()
    if organization:
        clauses.append(
            "EXISTS (SELECT 1 FROM org_memberships om "
            " WHERE om.user_id=u.id AND om.org_id=:org)"
        )
        params["org"] = organization
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT u.*,"
            "(SELECT o.name FROM org_memberships m JOIN org_units o ON o.id=m.org_id "
            " WHERE m.user_id=u.id AND o.parent_id IS NULL "
            " ORDER BY m.created_at LIMIT 1) AS org_name,"
            "(SELECT o.id FROM org_memberships m JOIN org_units o ON o.id=m.org_id "
            " WHERE m.user_id=u.id AND o.parent_id IS NULL "
            " ORDER BY m.created_at LIMIT 1) AS org_root_id,"
            "c.name AS community_name "
            "FROM users u LEFT JOIN org_units c ON c.id=u.community_id "
            f"{where} ORDER BY u.created_at DESC LIMIT 200",
            params,
        )
    return {
        "users": [
            {
                "id": row["id"],
                "username": row["username"],
                "role": row.get("role") or "user",
                "kind": row.get("kind") or "member",
                "qualification": row.get("qualification") or "unverified",
                "isEnabled": bool(int(row.get("is_enabled") or 0)),
                "isSuperAdmin": bool(int(row.get("is_super_admin") or 0)),
                "orgId": row.get("org_root_id") or "",
                "orgName": row.get("org_name") or "",
                "communityName": row.get("community_name") or "",
                "createdAt": row["created_at"],
            }
            for row in rows
        ]
    }


@router.post("/users/{user_id}/enabled")
async def set_user_enabled(
    request: Request,
    user_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    validate_origin(request)
    enabled = bool(body.get("enabled"))
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM users WHERE id=:id", {"id": user_id})
        if not row:
            fail(404, "USER_NOT_FOUND", "账号不存在")
        await execute(
            conn,
            "UPDATE users SET is_enabled=:enabled,updated_at=:now WHERE id=:id",
            {"enabled": 1 if enabled else 0, "now": now_iso(), "id": user_id},
        )
        if not enabled:
            await destroy_user_sessions(conn, user_id)
        await conn.commit()
    return {"ok": True, "enabled": enabled}


@router.post("/users/{user_id}/password")
async def reset_user_password(
    request: Request,
    user_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    validate_origin(request)
    password = str(body.get("password") or "")
    if len(password) < 6:
        fail(400, "WEAK_PASSWORD", "新密码至少 6 位")
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM users WHERE id=:id", {"id": user_id})
        if not row:
            fail(404, "USER_NOT_FOUND", "账号不存在")
        await accounts.set_password(conn, user_id, password)
        await destroy_user_sessions(conn, user_id)
        await conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 插件市场（只有平台管理员能上传，内容是声明式清单，不含可执行代码）
# ---------------------------------------------------------------------------


@router.get("/plugins")
async def list_plugin_packages(
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT p.id,p.slug,p.name,p.summary,p.category,p.icon,p.status,p.latest_version,"
            "p.created_at,p.updated_at,"
            "(SELECT COUNT(*) FROM plugin_installs i WHERE i.plugin_id=p.id) AS install_count,"
            "(SELECT COUNT(*) FROM plugin_versions v WHERE v.plugin_id=p.id) AS version_count "
            "FROM plugins p ORDER BY p.updated_at DESC",
        )
    return {
        "plugins": [
            {
                "id": row["id"],
                "slug": row["slug"],
                "name": row["name"],
                "summary": row["summary"],
                "category": row["category"],
                "icon": row["icon"],
                "status": row["status"],
                "version": row["latest_version"],
                "versions": int(row["version_count"] or 0),
                "installs": int(row["install_count"] or 0),
                "updatedAt": row["updated_at"],
            }
            for row in rows
        ],
        "directory": str(plugin_market.plugins_root()),
    }


@router.post("/plugins/upload")
async def upload_plugin_package(
    request: Request,
    file: UploadFile = File(...),
    changelog: str = Form(""),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    """上传 zip（根目录 manifest.json + 可选 md/图片），校验后建版本并直接上架。"""
    validate_origin(request)
    raw = await file.read()
    manifest, _ = plugin_market.read_manifest_file(raw)
    info = plugin_market.store_package(raw, manifest)
    now = now_iso()
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM plugins WHERE slug=:slug", {"slug": manifest.slug})
        plugin_id = row["id"] if row else str(uuid.uuid4())
        if row:
            await execute(
                conn,
                "UPDATE plugins SET name=:name,summary=:summary,category=:category,icon=:icon,"
                "latest_version=:v,status='published',updated_at=:now WHERE id=:id",
                {
                    "name": manifest.name,
                    "summary": manifest.summary,
                    "category": manifest.category,
                    "icon": manifest.icon,
                    "v": manifest.version,
                    "now": now,
                    "id": plugin_id,
                },
            )
        else:
            await execute(
                conn,
                "INSERT INTO plugins(id,slug,name,summary,category,icon,status,latest_version,"
                "installs,created_at,updated_at) VALUES(:id,:slug,:name,:summary,:category,:icon,"
                "'published',:v,0,:now,:now)",
                {
                    "id": plugin_id,
                    "slug": manifest.slug,
                    "name": manifest.name,
                    "summary": manifest.summary,
                    "category": manifest.category,
                    "icon": manifest.icon,
                    "v": manifest.version,
                    "now": now,
                },
            )
        await execute(
            conn,
            "REPLACE INTO plugin_versions(plugin_id,version,manifest,package_path,size,checksum,"
            "changelog,published_at) VALUES(:pid,:v,:manifest,:path,:size,:checksum,:changelog,:now)",
            {
                "pid": plugin_id,
                "v": manifest.version,
                "manifest": json_dump(manifest.model_dump()),
                "path": info["package_path"],
                "size": info["size"],
                "checksum": info["checksum"],
                "changelog": (changelog or manifest.changelog)[:500],
                "now": now,
            },
        )
    return {
        "ok": True,
        "id": plugin_id,
        "slug": manifest.slug,
        "name": manifest.name,
        "version": manifest.version,
        "path": info["package_path"],
    }


@router.post("/plugins/{plugin_id}/publish")
async def set_plugin_status(
    request: Request,
    plugin_id: str,
    body: dict[str, Any] = Body(...),
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    validate_origin(request)
    status = str(body.get("status") or "published")
    if status not in ("published", "offline", "draft"):
        fail(400, "INVALID_STATUS", "状态只能是 published / offline / draft")
    async with db.connect() as conn:
        row = await fetch_one(conn, "SELECT id FROM plugins WHERE id=:id", {"id": plugin_id})
        if not row:
            fail(404, "PLUGIN_NOT_FOUND", "插件不存在")
        await execute(
            conn,
            "UPDATE plugins SET status=:status,updated_at=:now WHERE id=:id",
            {"status": status, "now": now_iso(), "id": plugin_id},
        )
    return {"ok": True, "status": status}


@router.get("/plugins/{plugin_id}/installs")
async def list_plugin_installs(
    plugin_id: str,
    identity: str = Depends(platform_auth.require_platform_admin),
) -> dict:
    async with db.connect() as conn:
        rows = await fetch_all(
            conn,
            "SELECT i.user_id,i.version,i.enabled,i.installed_at,u.username "
            "FROM plugin_installs i LEFT JOIN users u ON u.id=i.user_id "
            "WHERE i.plugin_id=:id ORDER BY i.installed_at DESC",
            {"id": plugin_id},
        )
    return {
        "installs": [
            {
                "userId": row["user_id"],
                "username": row["username"] or "已删除账号",
                "version": row["version"],
                "enabled": bool(int(row["enabled"])),
                "installedAt": row["installed_at"],
            }
            for row in rows
        ]
    }
