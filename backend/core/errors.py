"""统一错误：所有接口错误都返回 {"code": "...", "message": "..."}。

前端已依赖这两个键（含 SSE 流里的 error 帧），字段名不能改。
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

logger = logging.getLogger("yxt.errors")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def fail(status: int, code: str, message: str) -> None:
    """service 层抛错入口（保持与原 Node 版 fail() 同名，便于对照）。"""
    raise ApiError(status, code, message)


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(
            {"code": exc.code, "message": exc.message}, status_code=exc.status
        )

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled error: %s", exc)
        return JSONResponse(
            {"code": "INTERNAL_ERROR", "message": "服务暂时不可用，请稍后重试。"},
            status_code=500,
        )
