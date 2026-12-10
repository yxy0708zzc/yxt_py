"""应用入口：装配路由、生命周期、静态托管。

启动：
    uvicorn backend.main:app --port 8602            （HTTP）
    python -m backend.main                          （按 .env 决定是否 TLS，见 ops/dev.py）

静态托管：
- 前端 dist 存在时托管到根路径，SPA 未命中一律回 index.html；
- index.html 里的内联脚本会计算 sha256 并写进 CSP，避免每次构建都要手改策略。
"""

from __future__ import annotations

import base64
import hashlib
import logging
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from backend.api import auth, cases, chat, documents, library, messages, org, plugins, site
from backend.ai import guides
from backend.core.config import settings
from backend.core.db import db
from backend.core.errors import install_error_handlers
from backend.manager import api as manage_api

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("yxt")

_CSP_CACHE: dict[str, str] = {}


def _csp_for(index_html: str) -> str:
    """把 index.html 里每段内联 <script> 的 sha256 加进 CSP，允许它执行。

    按内容哈希缓存：重新构建前端后无需重启服务，策略会自动跟着新 index.html 更新。
    """
    key = hashlib.sha256(index_html.encode("utf-8")).hexdigest()
    cached = _CSP_CACHE.get(key)
    if cached:
        return cached
    hashes = [
        "'sha256-" + base64.b64encode(hashlib.sha256(match.encode("utf-8")).digest()).decode() + "'"
        for match in re.findall(r"<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)</script>", index_html)
    ]
    policy = "; ".join(
        [
            "default-src 'self'",
            f"script-src 'self' {' '.join(hashes)}".strip(),
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "frame-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
        ]
    )
    _CSP_CACHE.clear()
    _CSP_CACHE[key] = policy
    return policy


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.data_path.mkdir(parents=True, exist_ok=True)
    settings.documents_path.mkdir(parents=True, exist_ok=True)
    await db.init_schema(settings.schema_path)
    logger.info("schema ready: %s", settings.schema_path)
    # 指导文档的书名清单拼在工具描述里，启动时从库里载入一次
    logger.info("guides loaded: %s", await guides.refresh())
    try:
        yield
    finally:
        await db.dispose()


app = FastAPI(title="亿心通", docs_url=None, redoc_url=None, lifespan=lifespan)
install_error_handlers(app)
for module in (auth, org, chat, documents, messages, cases, library, plugins, site, manage_api):
    app.include_router(module.router)
app.include_router(chat.history_router)


@app.get("/api/v1/health")
@app.get("/health")
async def health() -> dict:
    return {"ok": True}


_STATIC = settings.static_path


@app.get("/{full_path:path}", include_in_schema=False)
async def spa(full_path: str, request: Request) -> Response:
    """API 之外的请求全部交给前端；找不到文件时回 index.html。"""
    if full_path.startswith("api/"):
        return JSONResponse({"code": "NOT_FOUND", "message": "接口不存在"}, status_code=404)
    index = _STATIC / "index.html"
    if not index.exists():
        return JSONResponse(
            {"code": "NO_FRONTEND", "message": "前端构建产物不存在，请先 npm run build"},
            status_code=503,
        )
    target = (_STATIC / full_path).resolve()
    if full_path and target.is_file() and _STATIC in target.parents:
        # Vite 产物按内容哈希命名，可以长缓存；其余静态文件保持协商，避免改名后拿到旧图
        if full_path.startswith("assets/"):
            return FileResponse(
                target, headers={"Cache-Control": "public, max-age=31536000, immutable"}
            )
        return FileResponse(target, headers={"Cache-Control": "no-cache"})
    # 必须按字节读取：read_text 会把 CRLF 变成 LF，导致内联脚本的 sha256 与实际不一致
    html = index.read_bytes().decode("utf-8")
    return Response(
        html,
        media_type="text/html",
        headers={
            "Content-Security-Policy": _csp_for(html),
            # 每次构建都会换掉 chunk 文件名，index.html 必须回源校验，否则升级后白屏
            "Cache-Control": "no-cache, must-revalidate",
        },
    )

