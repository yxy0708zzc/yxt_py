"""指导文档库：给模型的"说明书书架"。

启动时扫描 `backend/content/guides/*.md`，解析文首 front-matter：
    ---
    id: yishi-xieshang
    name: 社区议事协商流程指引
    category: 议事协商
    when: 需要组织居民议事会、协商议事流程时
    keywords: 议事,协商,居民
    ---

对外只提供三个入口：
- `catalog_text()`：每篇一行的极简目录，拼进 read_guide 的工具描述；
- `read_guide(id)`：按编号/名称直读全文，单篇上限 4000 字；
- `index()`：结构化目录，供管理端或调试使用。

新增一篇规范 = 放一个 .md 文件 + 重启，不需要改代码。
"""

from __future__ import annotations

import re
from pathlib import Path

from backend.core.config import settings

MAX_GUIDE_CHARS = 4000
_FRONT_MATTER = re.compile(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$")


def _parse(path: Path) -> dict | None:
    try:
        raw = path.read_text("utf-8")
    except OSError:
        return None
    meta: dict[str, str] = {}
    body = raw
    matched = _FRONT_MATTER.match(raw)
    if matched:
        body = matched.group(2)
        for line in matched.group(1).splitlines():
            at = line.find(":")
            if at > 0:
                meta[line[:at].strip()] = line[at + 1 :].strip()
    fallback = path.stem
    return {
        "id": meta.get("id") or fallback,
        "name": meta.get("name") or fallback,
        "category": meta.get("category") or "通用",
        "when": meta.get("when") or "",
        "keywords": [item for item in re.split(r"[,，\s]+", meta.get("keywords", "")) if item],
        "content": body.strip(),
    }


def _load() -> list[dict]:
    root = settings.guides_path
    if not root.is_dir():
        return []
    guides = [_parse(path) for path in sorted(root.glob("*.md"))]
    return [guide for guide in guides if guide]


GUIDES: list[dict] = _load()


def index() -> list[dict]:
    return [
        {
            "id": guide["id"],
            "name": guide["name"],
            "category": guide["category"],
            "when": guide["when"],
            "keywords": guide["keywords"],
        }
        for guide in GUIDES
    ]


def catalog_text() -> str:
    return "\n".join(
        f"- {item['id']}｜{item['name']}｜适用于：{item['when'] or item['category']}"
        for item in index()
    )


def read_guide(guide_id: str) -> dict | None:
    key = str(guide_id or "").strip()
    if not key:
        return None
    lowered = key.lower()
    guide = (
        next((g for g in GUIDES if g["id"] == key), None)
        or next((g for g in GUIDES if g["name"] == key), None)
        or next((g for g in GUIDES if g["id"].lower() == lowered), None)
    )
    if not guide:
        return None
    truncated = len(guide["content"]) > MAX_GUIDE_CHARS
    content = (
        guide["content"][:MAX_GUIDE_CHARS] + "…（后文已省略）"
        if truncated
        else guide["content"]
    )
    return {
        "id": guide["id"],
        "name": guide["name"],
        "category": guide["category"],
        "content": content,
        "truncated": truncated,
        "length": len(guide["content"]),
    }
