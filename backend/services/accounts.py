"""账号 / 组织 / 消息（移植 Node 版 account-service.mjs）。

本文件按职责分成几段（同一域，不拆文件）：
    1. 账号：查询、创建、改密、启停用
    2. 个人信息：profile 读写
    3. 组织：单元树、成员、按部门名递归取收件人
    4. 消息中心：列表、已读、批量发送（含附件）
    5. 申请与资质：申请使用、资质提交与审核

业务规则（与 Node 版一致，改动前请先对照）：
- 批量发送排除发送人本人与已禁用账号，单次上限 200 人。
- 同一人可能同时属于「部门」和「下级组」，收件人必须按人去重，只投递一次。
- 部门名支持模糊匹配（全等 / 互相包含），并递归包含所有下级单元。
- 改密后该用户其他会话全部失效。
"""

from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.security import hash_password
from backend.core.util import json_dump, json_load, new_id, now_iso

# ---------------------------------------------------------------- 1. 账号


async def find_by_username(conn: AsyncConnection, username: str) -> dict | None:
    return await fetch_one(
        conn, "SELECT * FROM users WHERE username=:name", {"name": username}
    )


async def get_user(conn: AsyncConnection, user_id: str) -> dict | None:
    return await fetch_one(conn, "SELECT * FROM users WHERE id=:id", {"id": user_id})


async def create_user(
    conn: AsyncConnection,
    *,
    username: str,
    password: str = "",
    password_hash: str | None = None,
    role: str = "user",
    kind: str = "member",
    qualification: str = "unverified",
    permissions: list[str] | None = None,
) -> str:
    """创建账号。

    `password_hash` 给「由申请单开班」这类场景用：申请时已经存了 argon2 哈希，
    审批时直接拿来建号，明文密码全程不落库、不过内存。
    """
    exists = await find_by_username(conn, username)
    if exists:
        fail(409, "USERNAME_TAKEN", "该登录名已被使用")
    if not password_hash:
        if not password:
            fail(400, "PASSWORD_REQUIRED", "请设置初始密码")
        password_hash = hash_password(password)
    user_id = new_id()
    stamp = now_iso()
    await execute(
        conn,
        "INSERT INTO users(id,username,password_hash,role,kind,qualification,"
        "is_super_admin,is_enabled,permissions,created_at,updated_at) "
        "VALUES(:id,:name,:hash,:role,:kind,:qual,'0',1,:perms,:created,:updated)",
        {
            "id": user_id,
            "name": username,
            "hash": password_hash,
            "role": role,
            "kind": kind,
            "qual": qualification,
            "perms": json_dump(permissions or []),
            "created": stamp,
            "updated": stamp,
        },
    )
    return user_id


# ---------------------------------------------------------------- 1.1 使用申请


def application_view(row: dict) -> dict:
    """申请单对外视图：剥掉密码哈希，只留可展示字段。"""
    data = json_load(row.get("payload"), {}) or {}
    data.pop("passwordHash", None)
    return {
        "id": row["id"],
        "status": row["status"],
        "reason": row.get("reason"),
        "created_at": row["created_at"],
        **data,
    }


async def set_password(conn: AsyncConnection, user_id: str, password: str) -> None:
    if len(password) < 6:
        fail(400, "WEAK_PASSWORD", "密码至少 6 位")
    await execute(
        conn,
        "UPDATE users SET password_hash=:hash,updated_at=:now WHERE id=:id",
        {"hash": hash_password(password), "now": now_iso(), "id": user_id},
    )


# ---------------------------------------------------------------- 2. 个人信息

PROFILE_FIELDS = ("name", "phone", "email", "role", "region", "dataLevel")

# 社区档案：全部选填，有值才注入提示词
COMMUNITY_FIELDS = (
    "name",
    "type",
    "population",
    "households",
    "elderlyRatio",
    "focusGroups",
    "units",
    "mechanisms",
    "frequentIssues",
    "resources",
    "note",
)


async def get_profile(conn: AsyncConnection, user_id: str) -> dict:
    row = await fetch_one(
        conn, "SELECT payload FROM user_profiles WHERE user_id=:id", {"id": user_id}
    )
    return json_load(row["payload"], {}) if row else {}


async def save_profile(conn: AsyncConnection, user_id: str, payload: Any) -> dict:
    source = payload or {}
    data = {key: str(source.get(key, "") or "")[:120] for key in PROFILE_FIELDS}
    community = source.get("community")
    if isinstance(community, dict):
        data["community"] = {
            key: str(community.get(key, "") or "")[:300] for key in COMMUNITY_FIELDS
        }
    else:
        # 本次没传社区档案就保留库里原有的，避免被整体覆盖成空
        existing = await get_profile(conn, user_id)
        if isinstance(existing.get("community"), dict):
            data["community"] = existing["community"]
    await execute(
        conn,
        "INSERT INTO user_profiles(user_id,payload,updated_at) VALUES(:id,:json,:now) "
        "ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=VALUES(updated_at)",
        {"id": user_id, "json": json_dump(data), "now": now_iso()},
    )
    return data


# ---------------------------------------------------------------- 3. 组织


async def membership_of(conn: AsyncConnection, user_id: str) -> dict | None:
    return await fetch_one(
        conn, "SELECT * FROM org_memberships WHERE user_id=:id LIMIT 1", {"id": user_id}
    )


async def org_units(conn: AsyncConnection, org_id: str) -> list[dict]:
    return await fetch_all(
        conn,
        "SELECT id,name,parent_id FROM org_units WHERE org_id=:org ORDER BY name",
        {"org": org_id},
    )


def descendants(units: list[dict], root_ids: set[str]) -> set[str]:
    """递归收集所有下级单元 id（含自身）。"""
    children: dict[str, list[str]] = {}
    for unit in units:
        if unit.get("parent_id"):
            children.setdefault(unit["parent_id"], []).append(unit["id"])
    picked: set[str] = set()
    stack = list(root_ids)
    while stack:
        current = stack.pop()
        if current in picked:
            continue
        picked.add(current)
        stack.extend(children.get(current, []))
    return picked


async def unit_members(conn: AsyncConnection, unit_ids: set[str]) -> list[dict]:
    if not unit_ids:
        return []
    marks = ",".join(f":u{i}" for i in range(len(unit_ids)))
    params = {f"u{i}": unit_id for i, unit_id in enumerate(unit_ids)}
    rows = await fetch_all(
        conn,
        f"SELECT m.unit_id,m.user_id,m.title,u.username FROM org_members m "
        f"JOIN users u ON u.id=m.user_id WHERE m.unit_id IN ({marks}) AND u.is_enabled=1",
        params,
    )
    return rows


def _manage_scope(
    user_id: str, membership: dict, units: list[dict], member_rows: list[dict]
) -> set[str]:
    """管辖范围：admin 全组织；manager 为自己所在部门及其下级；member 只读。

    范围决定前端哪些部门卡片显示「人员」按钮、右键菜单是否可用，
    以及后端写接口是否放行（两边用同一套规则）。
    """
    if not membership:
        return set()
    if membership["role"] == "admin":
        return {unit["id"] for unit in units}
    if membership["role"] != "manager":
        return set()
    affiliated = {
        row["unit_id"]
        for row in member_rows
        if row["user_id"] == user_id and row["unit_id"]
    }
    if not affiliated:
        # 还没挂在任何部门时按全组织处理，便于先把部门树搭起来
        return {unit["id"] for unit in units}
    return descendants(units, affiliated)


async def manage_scope(conn: AsyncConnection, user_id: str, membership: dict) -> set[str]:
    """独立计算管辖范围，供写接口做「只能管自己部门及下级」的校验。"""
    units = await org_units(conn, membership["org_id"])
    rows = await fetch_all(
        conn,
        "SELECT m.unit_id,m.user_id FROM org_members m "
        "JOIN org_units ou ON ou.id=m.unit_id WHERE ou.org_id=:org",
        {"org": membership["org_id"]},
    )
    return _manage_scope(user_id, membership, units, rows)


async def org_tree(conn: AsyncConnection, user_id: str) -> dict:
    membership = await membership_of(conn, user_id)
    if not membership:
        return {
            "org": None,
            "units": [],
            "members": [],
            "candidates": [],
            "canManage": False,
            "role": None,
        }
    org_id = membership["org_id"]
    org = await fetch_one(
        conn, "SELECT id,org_id,name FROM org_units WHERE id=:id", {"id": org_id}
    )
    units = await org_units(conn, org_id)
    # 以组织归属为主表左连接部门：刚加入组织、还没分配部门的人也要出现在名单里
    rows = await fetch_all(
        conn,
        "SELECT ms.user_id,u.username,m.unit_id,m.title FROM org_memberships ms "
        "JOIN users u ON u.id=ms.user_id "
        "LEFT JOIN org_members m ON m.user_id=ms.user_id "
        "  AND m.unit_id IN (SELECT id FROM org_units WHERE org_id=:org) "
        "WHERE ms.org_id=:org AND u.is_enabled=1",
        {"org": org_id},
    )
    scope = _manage_scope(user_id, membership, units, rows)
    by_unit: dict[str, list[dict]] = {}
    for row in rows:
        if not row["unit_id"]:
            continue
        by_unit.setdefault(row["unit_id"], []).append(
            {"userId": row["user_id"], "username": row["username"], "title": row["title"] or ""}
        )
    tree = [
        {
            "id": unit["id"],
            "name": unit["name"],
            "parentId": unit["parent_id"],
            "sortOrder": 0,
            # 前端据此显示「人员」按钮与右键菜单
            "canManage": unit["id"] in scope,
            "members": by_unit.get(unit["id"], []),
        }
        for unit in units
    ]
    candidates = await fetch_all(
        conn,
        "SELECT u.id,u.username FROM users u WHERE u.is_enabled=1 "
        "AND (u.id NOT IN (SELECT user_id FROM org_memberships) "
        "     OR u.id IN (SELECT user_id FROM org_memberships WHERE org_id=:org)) "
        "AND NOT EXISTS (SELECT 1 FROM org_members m JOIN org_units ou ON ou.id=m.unit_id "
        "                WHERE m.user_id=u.id AND ou.org_id=:org) "
        "ORDER BY u.username",
        {"org": org_id},
    )
    return {
        "org": {"id": org["id"], "name": org["name"]} if org else None,
        "units": tree,
        "members": [
            {
                "unitId": row["unit_id"],
                "userId": row["user_id"],
                "username": row["username"],
                "title": row["title"] or "",
            }
            for row in rows
        ],
        "candidates": candidates,
        "canManage": membership["role"] in ("admin", "manager"),
        "role": membership["role"],
    }


async def unit_of(conn: AsyncConnection, org_id: str, unit_id: str) -> dict | None:
    """取本组织内的单元；跨组织一律当作不存在。"""
    return await fetch_one(
        conn,
        "SELECT id,name,parent_id FROM org_units WHERE id=:id AND org_id=:org",
        {"id": unit_id, "org": org_id},
    )


async def create_unit(
    conn: AsyncConnection, org_id: str, name: str, parent_id: str | None
) -> str:
    name = (name or "").strip()[:64]
    if not name:
        fail(400, "UNIT_NAME_REQUIRED", "请填写部门名称")
    parent = await unit_of(conn, org_id, parent_id) if parent_id else None
    if parent_id and not parent:
        fail(404, "UNIT_NOT_FOUND", "上级部门不存在")
    unit_id = new_id()
    await execute(
        conn,
        "INSERT INTO org_units(id,org_id,name,parent_id,created_at) "
        "VALUES(:id,:org,:name,:parent,:now)",
        {
            "id": unit_id,
            "org": org_id,
            "name": name,
            "parent": parent_id or org_id,
            "now": now_iso(),
        },
    )
    return unit_id


async def rename_unit(conn: AsyncConnection, org_id: str, unit_id: str, name: str) -> None:
    name = (name or "").strip()[:64]
    if not name:
        fail(400, "UNIT_NAME_REQUIRED", "请填写部门名称")
    target = await unit_of(conn, org_id, unit_id)
    if not target:
        fail(404, "UNIT_NOT_FOUND", "部门不存在")
    await execute(
        conn, "UPDATE org_units SET name=:name WHERE id=:id", {"name": name, "id": unit_id}
    )


async def delete_unit(conn: AsyncConnection, org_id: str, unit_id: str) -> None:
    target = await unit_of(conn, org_id, unit_id)
    if not target:
        fail(404, "UNIT_NOT_FOUND", "部门不存在")
    if not target.get("parent_id"):
        fail(400, "CANNOT_DELETE_ROOT", "根部门不能删除")
    scope = descendants(await org_units(conn, org_id), {unit_id})
    marks = ",".join(f":d{i}" for i in range(len(scope)))
    params = {f"d{i}": value for i, value in enumerate(scope)}
    await execute(conn, f"DELETE FROM org_members WHERE unit_id IN ({marks})", params)
    await execute(conn, f"DELETE FROM org_units WHERE id IN ({marks})", params)


async def add_unit_member(
    conn: AsyncConnection, org_id: str, unit_id: str, user_id: str, title: str
) -> None:
    if not await unit_of(conn, org_id, unit_id):
        fail(404, "UNIT_NOT_FOUND", "部门不存在")
    if not await get_user(conn, user_id):
        fail(404, "USER_NOT_FOUND", "账号不存在")
    current = await membership_of(conn, user_id)
    if current and current["org_id"] != org_id:
        fail(409, "ALREADY_IN_ANOTHER_ORGANIZATION", "该成员已属于其他组织")
    # 一人只能挂一个部门：已在别的部门时必须先移出
    placed = await fetch_one(
        conn,
        "SELECT m.unit_id,ou.name FROM org_members m JOIN org_units ou ON ou.id=m.unit_id "
        "WHERE m.user_id=:uid AND ou.org_id=:org",
        {"uid": user_id, "org": org_id},
    )
    if placed and placed["unit_id"] != unit_id:
        fail(
            409,
            "ALREADY_IN_UNIT",
            f"该成员已在「{placed['name']}」，请先从原部门移出再分配",
        )
    await execute(
        conn,
        "INSERT INTO org_members(unit_id,user_id,title,created_at) "
        "VALUES(:u,:uid,:title,:now) ON DUPLICATE KEY UPDATE title=VALUES(title)",
        {"u": unit_id, "uid": user_id, "title": (title or "").strip()[:64], "now": now_iso()},
    )
    if not current:
        await execute(
            conn,
            "INSERT INTO org_memberships(org_id,user_id,role,created_at) "
            "VALUES(:o,:uid,'member',:now)",
            {"o": org_id, "uid": user_id, "now": now_iso()},
        )


async def remove_unit_member(
    conn: AsyncConnection, org_id: str, unit_id: str, user_id: str
) -> None:
    if not await unit_of(conn, org_id, unit_id):
        fail(404, "UNIT_NOT_FOUND", "部门不存在")
    await execute(
        conn,
        "DELETE FROM org_members WHERE unit_id=:u AND user_id=:uid",
        {"u": unit_id, "uid": user_id},
    )


# ---------------------------------------------------------------- 3.1 邀请码（一次性，手动生成）

# 去掉 0/O/1/I/L 这类容易看错的字符，避免口头/截图传递时出错。
INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
INVITE_LENGTH = 8


def _new_invite_value() -> str:
    return "".join(secrets.choice(INVITE_ALPHABET) for _ in range(INVITE_LENGTH))


def normalize_invite_code(value: str) -> str:
    """邀请码只有大写字母与数字，用户输入的横杠/空格/小写一律规整掉。"""
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())


async def list_invites(conn: AsyncConnection, org_id: str) -> list[dict]:
    """邀请码列表（可累积）：可用 / 已使用。删掉的码直接不存在。"""
    rows = await fetch_all(
        conn,
        "SELECT i.code,i.created_at,i.used_at,"
        "u.username AS used_name,c.username AS created_name "
        "FROM org_invites i "
        "LEFT JOIN users u ON u.id=i.used_by "
        "LEFT JOIN users c ON c.id=i.created_by "
        "WHERE i.org_id=:org ORDER BY i.created_at DESC LIMIT 100",
        {"org": org_id},
    )
    return [
        {
            "code": row["code"],
            "createdAt": row["created_at"],
            "usedAt": row["used_at"],
            "usedByName": row["used_name"],
            "createdByName": row["created_name"],
            "status": "used" if row["used_at"] else "available",
        }
        for row in rows
    ]


async def create_invite_code(
    conn: AsyncConnection, org_id: str, created_by: str | None = None
) -> dict:
    """新建一个一次性邀请码；旧码不受影响（积累制度）。"""
    for _ in range(20):
        code = _new_invite_value()
        if not await fetch_one(conn, "SELECT code FROM org_invites WHERE code=:c", {"c": code}):
            await execute(
                conn,
                "INSERT INTO org_invites(code,org_id,created_by,created_at) "
                "VALUES(:c,:o,:by,:t)",
                {"c": code, "o": org_id, "by": created_by, "t": now_iso()},
            )
            return {"code": code}
    fail(500, "INVITE_CODE_FAILED", "邀请码生成失败，请重试")


async def delete_invite(conn: AsyncConnection, org_id: str, code: str) -> None:
    """删除一个还没被使用过的邀请码（真删）。"""
    value = normalize_invite_code(code)
    if not value:
        fail(400, "INVITE_CODE_REQUIRED", "请选择要删除的邀请码")
    row = await fetch_one(
        conn,
        "SELECT used_at FROM org_invites WHERE code=:c AND org_id=:o",
        {"c": value, "o": org_id},
    )
    if not row:
        fail(404, "INVITE_NOT_FOUND", "邀请码不存在")
    if row["used_at"]:
        fail(409, "INVITE_USED", "该邀请码已被使用，不能删除")
    await execute(
        conn, "DELETE FROM org_invites WHERE code=:c AND org_id=:o", {"c": value, "o": org_id}
    )


async def join_org_by_invite(conn: AsyncConnection, user_id: str, code: str) -> dict:
    """无组织账号凭邀请码加入组织；邀请码用掉即失效，其余码继续有效。"""
    value = normalize_invite_code(code)
    if not value:
        fail(400, "INVITE_CODE_REQUIRED", "请输入邀请码")
    if await membership_of(conn, user_id):
        fail(409, "ALREADY_IN_ORGANIZATION", "你已经属于一个组织了")
    row = await fetch_one(
        conn,
        "SELECT i.code,o.id AS org_id,o.name AS org_name FROM org_invites i "
        "JOIN org_units o ON o.id=i.org_id "
        "WHERE i.code=:c AND i.used_at IS NULL",
        {"c": value},
    )
    if not row:
        fail(400, "INVALID_INVITE_CODE", "邀请码无效或已被使用")
    stamp = now_iso()
    await execute(
        conn,
        "INSERT INTO org_memberships(org_id,user_id,role,created_at) "
        "VALUES(:o,:uid,'member',:now)",
        {"o": row["org_id"], "uid": user_id, "now": stamp},
    )
    await execute(
        conn,
        "UPDATE org_invites SET used_by=:u,used_at=:t WHERE code=:c",
        {"u": user_id, "t": stamp, "c": value},
    )
    return {"org": {"id": row["org_id"], "name": row["org_name"]}}


# ---------------------------------------------------------------- 3.2 开除（重置为刚注册状态）

_TABLES_DELETED_ON_DISMISS = (
    "org_members",
    "org_memberships",
    "chat_messages",
    "chat_conversations",
    "chat_snapshots",
    "conversation_digests",
    "messages",
    "qualification_requests",
    "sessions",
)


async def reset_member(conn: AsyncConnection, user_id: str) -> dict:
    """开除成员：与组织完全切割，清空业务数据，保留账号与个人信息。

    保留：users 行（登录名/密码）、user_profiles（姓名/手机/邮箱/地区/分级）、
          local_cases（案例属于系统级内容，不随人删除）。
    清空：组织关系、对话、文档、附件、站内消息、资质申请、会话。
    开除后账号仍可登录，处于「无组织」状态，可被任何组织重新邀请。
    """
    documents = await fetch_all(
        conn, "SELECT id,ext FROM chat_documents WHERE user_id=:u", {"u": user_id}
    )
    attachments = await fetch_all(
        conn, "SELECT id,ext FROM chat_attachments WHERE user_id=:u", {"u": user_id}
    )
    for table in _TABLES_DELETED_ON_DISMISS:
        await execute(conn, f"DELETE FROM {table} WHERE user_id=:u", {"u": user_id})
    await execute(conn, "DELETE FROM chat_documents WHERE user_id=:u", {"u": user_id})
    await execute(conn, "DELETE FROM chat_attachments WHERE user_id=:u", {"u": user_id})
    await execute(
        conn,
        "UPDATE users SET qualification='unverified',community_id=NULL,updated_at=:now "
        "WHERE id=:u",
        {"now": now_iso(), "u": user_id},
    )
    # 磁盘文件最后清理：失败只记录，不影响数据库状态
    for row in documents:
        try:
            (settings.documents_path / f"{row['id']}.{row['ext']}").unlink(missing_ok=True)
        except OSError:
            pass
    for row in attachments:
        try:
            (settings.data_path / "attachments" / f"{row['id']}.{row['ext']}").unlink(
                missing_ok=True
            )
        except OSError:
            pass
    return {"documents": len(documents), "attachments": len(attachments)}


# ---------------------------------------------------------------- 3.3 新建组织（含管理员账号）


async def create_organization(
    conn: AsyncConnection,
    *,
    name: str,
    admin_username: str,
    admin_password: str,
    admin_name: str = "",
) -> dict:
    """系统管理员建组织：同时创建组织根节点与该组织的管理员账号。

    管理员是正式账号（不进 applications、不需要审核），建好即可登录。
    """
    name = (name or "").strip()[:64]
    admin_username = (admin_username or "").strip()
    if not name:
        fail(400, "ORG_NAME_REQUIRED", "请填写组织名称")
    if not admin_username:
        fail(400, "USERNAME_REQUIRED", "请填写管理员登录名")
    if len(admin_password or "") < 6:
        fail(400, "WEAK_PASSWORD", "初始密码至少 6 位")
    if await fetch_one(
        conn, "SELECT id FROM org_units WHERE parent_id IS NULL AND name=:n", {"n": name}
    ):
        fail(409, "ORG_EXISTS", "已存在同名组织")

    org_id = new_id()
    stamp = now_iso()
    await execute(
        conn,
        "INSERT INTO org_units(id,org_id,name,parent_id,created_at) "
        "VALUES(:id,:id,:name,NULL,:now)",
        {"id": org_id, "name": name, "now": stamp},
    )
    user_id = await create_user(
        conn,
        username=admin_username,
        password=admin_password,
        role="admin",
        kind="admin",
    )
    await execute(
        conn,
        "INSERT INTO org_memberships(org_id,user_id,role,created_at) "
        "VALUES(:o,:u,'admin',:now)",
        {"o": org_id, "u": user_id, "now": stamp},
    )
    await execute(
        conn,
        "INSERT INTO org_members(unit_id,user_id,title,created_at) "
        "VALUES(:u,:uid,'管理员',:now)",
        {"u": org_id, "uid": user_id, "now": stamp},
    )
    await save_profile(conn, user_id, {"name": (admin_name or admin_username).strip()[:120]})
    return {
        "org": {"id": org_id, "name": name},
        "admin": {"id": user_id, "username": admin_username},
    }


# ---------------------------------------------------------------- 4. 消息中心

MAX_BULK_RECIPIENTS = 200
MAX_ATTACHMENTS = 5


async def list_messages(conn: AsyncConnection, user_id: str) -> list[dict]:
    rows = await fetch_all(
        conn,
        "SELECT * FROM messages WHERE user_id=:uid ORDER BY created_at DESC LIMIT 200",
        {"uid": user_id},
    )
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "body": row["body"],
            "createdAt": row["created_at"],
            "read": bool(int(row["is_read"] or 0)),
            "attachments": json_load(row.get("attachments"), []) or [],
        }
        for row in rows
    ]


async def mark_read(conn: AsyncConnection, user_id: str, message_id: str) -> None:
    await execute(
        conn,
        "UPDATE messages SET is_read=1 WHERE id=:id AND user_id=:uid",
        {"id": message_id, "uid": user_id},
    )


async def notify(
    conn: AsyncConnection,
    user_id: str,
    title: str,
    body: str,
    attachments: list[dict] | None = None,
    *,
    sender_id: str | None = None,
    batch_id: str | None = None,
) -> str:
    message_id = new_id()
    await execute(
        conn,
        "INSERT INTO messages(id,user_id,sender_id,batch_id,title,body,is_read,attachments,created_at) "
        "VALUES(:id,:uid,:sid,:bid,:title,:body,0,:files,:now)",
        {
            "id": message_id,
            "uid": user_id,
            "sid": sender_id,
            "bid": batch_id,
            "title": title[:120],
            "body": body,
            "files": json_dump(attachments or []),
            "now": now_iso(),
        },
    )
    return message_id


async def list_sent(conn: AsyncConnection, user_id: str) -> list[dict]:
    """已发送：同一次群发（batch_id）聚合成一条。"""
    rows = await fetch_all(
        conn,
        "SELECT COALESCE(batch_id,id) AS batch_id, ANY_VALUE(title) AS title, "
        "ANY_VALUE(body) AS body, ANY_VALUE(created_at) AS created_at, "
        "ANY_VALUE(attachments) AS attachments, COUNT(*) AS recipients "
        "FROM messages WHERE sender_id=:uid GROUP BY COALESCE(batch_id,id) "
        "ORDER BY created_at DESC LIMIT 200",
        {"uid": user_id},
    )
    return [
        {
            "id": row["batch_id"],
            "title": row["title"],
            "body": row["body"],
            "createdAt": row["created_at"],
            "recipients": int(row["recipients"] or 0),
            "attachments": json_load(row["attachments"], []) or [],
        }
        for row in rows
    ]


def _match_units(units: list[dict], names: list[str]) -> tuple[set[str], list[str]]:
    """部门名模糊匹配（全等 / 互相包含），并递归包含所有下级单元。"""
    hits = {
        unit["id"]
        for unit in units
        for name in names
        if unit["name"] == name or name in unit["name"] or unit["name"] in name
    }
    picked = descendants(units, hits)
    departments = [unit["name"] for unit in units if unit["id"] in hits]
    return picked, departments


async def bulk_send(
    conn: AsyncConnection,
    *,
    sender_id: str,
    unit_names: list[str],
    subject: str,
    body: str,
    dry_run: bool = True,
    attachments: list[dict] | None = None,
) -> dict:
    membership = await membership_of(conn, sender_id)
    if not membership:
        fail(403, "NO_ORGANIZATION", "你还没有加入任何组织")

    title = str(subject or "").strip()[:60]
    content = str(body or "").strip()[:1500]
    if not title or not content:
        fail(400, "INVALID_MESSAGE", "消息标题和正文不能为空")
    names = [str(item or "").strip() for item in unit_names or [] if str(item or "").strip()]
    if not names:
        fail(400, "INVALID_MESSAGE", "请指定至少一个部门")

    files = [item for item in (attachments or []) if item and item.get("id")][:MAX_ATTACHMENTS]
    units = await org_units(conn, membership["org_id"])
    unit_ids, departments = _match_units(units, names)
    if not unit_ids:
        fail(404, "UNIT_NOT_FOUND", f"组织中没有找到部门：{'、'.join(names)}")

    # 同一人可能同时挂在部门和下级组里，按人去重，只投递一次
    rows = await unit_members(conn, unit_ids)
    recipients: dict[str, dict] = {}
    for row in rows:
        if row["user_id"] == sender_id:
            continue
        current = recipients.get(row["user_id"])
        if current is None:
            recipients[row["user_id"]] = {
                "userId": row["user_id"],
                "username": row["username"],
                "title": row["title"] or "",
            }
        elif not current["title"] and row["title"]:
            current["title"] = row["title"]

    people = list(recipients.values())
    if not people:
        fail(409, "NO_RECIPIENTS", "这些部门里没有其他可接收消息的成员")
    if len(people) > MAX_BULK_RECIPIENTS:
        fail(400, "TOO_MANY_RECIPIENTS", f"收件人 {len(people)} 人，超过单次发送上限 {MAX_BULK_RECIPIENTS} 人")

    if dry_run:
        return {
            "ok": True,
            "dry_run": True,
            "departments": departments,
            "total": len(people),
            "recipients": people,
            "attachments": [item.get("filename") for item in files],
        }

    sender = await get_user(conn, sender_id)
    signature = (sender or {}).get("username") or "社区工作智能体"
    payload = f"{content}\n\n—— {signature} · 站内消息"
    batch = new_id()
    for person in people:
        await notify(
            conn,
            person["userId"],
            title,
            payload,
            files,
            sender_id=sender_id,
            batch_id=batch,
        )
    return {
        "ok": True,
        "dry_run": False,
        "batchId": batch,
        "departments": departments,
        "total": len(people),
        "attachments": [item.get("filename") for item in files],
    }


