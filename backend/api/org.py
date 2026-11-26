"""组织架构写操作：部门增删改、成员调配、邀请码、开除。

读取（org/tree）在 api/auth.py，因为登录后首屏就会用到。
权限：
- 组织管理员（membership.role = 'admin'）：部门、成员、邀请码、开除。
- 部门负责人（'manager'）：部门与成员调配，不能生成邀请码、不能开除。
- 只能操作自己组织内的单元。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from backend.core.db import db
from backend.core.errors import fail
from backend.core.security import current_user, validate_origin
from backend.services import accounts

router = APIRouter(prefix="/api/local-auth/org", tags=["org"])


async def _require_editor(conn, user: dict) -> dict:
    membership = await accounts.membership_of(conn, user["id"])
    if not membership:
        fail(403, "NO_ORGANIZATION", "你还没有加入任何组织")
    if membership["role"] not in ("admin", "manager"):
        fail(403, "FORBIDDEN", "当前角色仅可查看组织架构")
    return membership


async def _require_admin(conn, user: dict) -> dict:
    membership = await _require_editor(conn, user)
    if membership["role"] != "admin":
        fail(403, "FORBIDDEN", "只有组织管理员可以执行该操作")
    return membership


async def _require_scope(conn, user: dict, membership: dict, unit_id: str) -> None:
    """部门负责人只能改自己所在部门及下级，与前端卡片按钮的显示范围一致。"""
    scope = await accounts.manage_scope(conn, user["id"], membership)
    if unit_id not in scope:
        fail(403, "FORBIDDEN", "只能管理自己所在部门及下级部门")


# ---------------------------------------------------------------- 部门


@router.post("/units/create")
async def create_unit(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_editor(conn, user)
        parent_id = str(body.get("parentId") or "") or membership["org_id"]
        await _require_scope(conn, user, membership, parent_id)
        await accounts.create_unit(
            conn,
            membership["org_id"],
            str(body.get("name") or ""),
            parent_id,
        )
        return await accounts.org_tree(conn, user["id"])


@router.post("/units/update")
async def rename_unit(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_editor(conn, user)
        unit_id = str(body.get("id") or "")
        await _require_scope(conn, user, membership, unit_id)
        await accounts.rename_unit(
            conn,
            membership["org_id"],
            unit_id,
            str(body.get("name") or ""),
        )
        return await accounts.org_tree(conn, user["id"])


@router.post("/units/delete")
async def delete_unit(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_editor(conn, user)
        unit_id = str(body.get("id") or "")
        await _require_scope(conn, user, membership, unit_id)
        await accounts.delete_unit(conn, membership["org_id"], unit_id)
        return await accounts.org_tree(conn, user["id"])


# ---------------------------------------------------------------- 成员调配


@router.post("/members/add")
async def add_member(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_editor(conn, user)
        unit_id = str(body.get("unitId") or "")
        await _require_scope(conn, user, membership, unit_id)
        await accounts.add_unit_member(
            conn,
            membership["org_id"],
            unit_id,
            str(body.get("userId") or ""),
            str(body.get("title") or ""),
        )
        return await accounts.org_tree(conn, user["id"])


@router.post("/members/remove")
async def remove_member(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_editor(conn, user)
        unit_id = str(body.get("unitId") or "")
        await _require_scope(conn, user, membership, unit_id)
        await accounts.remove_unit_member(
            conn,
            membership["org_id"],
            unit_id,
            str(body.get("userId") or ""),
        )
        return await accounts.org_tree(conn, user["id"])


@router.post("/members/dismiss")
async def dismiss_member(request: Request, body: dict[str, Any]) -> dict:
    """开除：与组织完全切割并清空业务数据（案例与个人信息保留）。"""
    validate_origin(request)
    user = await current_user(request)
    target_id = str(body.get("userId") or "")
    async with db.connect() as conn:
        membership = await _require_admin(conn, user)
        if not target_id:
            fail(400, "USER_REQUIRED", "请选择要开除的成员")
        if target_id == user["id"]:
            fail(400, "CANNOT_DISMISS_SELF", "不能开除自己")
        target = await accounts.membership_of(conn, target_id)
        if not target or target["org_id"] != membership["org_id"]:
            fail(404, "MEMBER_NOT_FOUND", "该成员不在本组织")
        removed = await accounts.reset_member(conn, target_id)
        return {"ok": True, "removed": removed}


# ---------------------------------------------------------------- 邀请码


@router.get("/invites")
async def list_invites(request: Request) -> dict:
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_admin(conn, user)
        return {"invites": await accounts.list_invites(conn, membership["org_id"])}


@router.post("/invites")
async def create_invite(request: Request) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_admin(conn, user)
        return await accounts.create_invite_code(conn, membership["org_id"], user["id"])


@router.post("/invites/delete")
async def delete_invite(request: Request, body: dict[str, Any]) -> dict:
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        membership = await _require_admin(conn, user)
        await accounts.delete_invite(conn, membership["org_id"], str(body.get("code") or ""))
    return {"ok": True}


@router.post("/join")
async def join_organization(request: Request, body: dict[str, Any]) -> dict:
    """无组织账号凭邀请码加入组织（邀请码一次性）。"""
    validate_origin(request)
    user = await current_user(request)
    async with db.connect() as conn:
        return await accounts.join_org_by_invite(
            conn, user["id"], str(body.get("code") or "")
        )


# ---------------------------------------------------------------- 旧接口兼容


@router.post("/members")
async def add_member_legacy(request: Request, body: dict[str, Any]) -> dict:
    return await add_member(request, body)


@router.delete("/members")
async def remove_member_legacy(request: Request) -> dict:
    body = {
        "unitId": request.query_params.get("unitId") or "",
        "userId": request.query_params.get("userId") or "",
    }
    await remove_member(request, body)
    return {"ok": True}


