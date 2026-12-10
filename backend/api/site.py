"""站点级杂项接口（`/api/v1/**`）。

这一组接口是**旧 Node 版契约**的兼容层，两个约定必须守住：
1. 响应包一层 `{ "data": ... }`（前端 `siteUpdateRequest()` 取 `result.data`）；
2. 出错时返回 `{ "message": "..." }`，由前端 toast。

目前只有「桌面客户端更新检查」：本仓库不做压缩包分发，后端固定回“无更新”，
作用是让前端 `SiteUpdateNotice` 的探测不再刷 404（见 docs/18 · D-09）。
真要启用更新通道时，把 `release` 换成数据库里的一条发布记录即可。
"""

from __future__ import annotations

from fastapi import APIRouter

from backend.core.config import settings

router = APIRouter(prefix="/api/v1", tags=["site"])


@router.get("/site/update")
async def site_update() -> dict:
    """更新检查：当前实例未接入更新源，永远返回“没有新版本”。"""
    return {
        "data": {
            "current_version": settings.yxt_app_version,
            "update": None,
            "check_message": "本实例未启用桌面客户端更新通道",
        }
    }
