"""对话附件：用户上传的资料文件。

与"生成的文档"（services/documents.py）分开：这里是输入，那边是产出。
- 存盘：data/attachments/{id}{.ext}
- 登记：chat_attachments（状态 ready → 发送后 bound）
- 文本抽取：pdf / docx / xlsx / txt / md / csv / json 抽成纯文本（最多 16384 字），供模型阅读；
  图片与扫描件 PDF 没有文字层，改为压缩后以 image_url 交给多模态模型（原文件不动）。
- 压缩副本缓存在 attachments/thumbs/，长边 1024、JPEG q80，扫描件按 150 DPI 渲染前 5 页。

限制（整段对话累计，不是单轮）：
- 附件总数 10 个、图片 12 张、合计 25 MiB（已绑定的历史附件也计数）。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from backend.core.config import settings
from backend.core.db import execute, fetch_all, fetch_one
from backend.core.errors import fail
from backend.core.util import new_id, now_iso

MAX_FILES_PER_CONVERSATION = 10
MAX_IMAGES_PER_CONVERSATION = 12
MAX_CONVERSATION_BYTES = 25 * 1024 * 1024
MAX_FILE_BYTES = 10 * 1024 * 1024
ALLOWED_EXT = {
    "pdf", "docx", "xlsx", "csv", "txt", "md", "json", "png", "jpg", "jpeg", "webp",
}
MAX_TEXT_CHARS = 16384

# 视觉：图片不再只给文件名，而是压缩后以 image_url 形式交给模型。
# 原文件不动，压缩只影响「模型看到的副本」，结果缓存到 attachments/thumbs/。
IMAGE_EXTS = {"png", "jpg", "jpeg", "webp"}
VISION_MAX_EDGE = 1024
VISION_JPEG_QUALITY = 80
VISION_MAX_PDF_PAGES = 20
VISION_PDF_DPI = 150

# 后续轮次继续带上历史附件的预算：文本合计多少字、最多几张图
PRIOR_TEXT_BUDGET = 16384
PRIOR_MAX_IMAGES = 5
PRIOR_MAX_PDF_PAGES = 20

# 进程内 data URL 缓存：命中后不再重复编码（换了进程自动失效）
_DATA_URL_CACHE: dict[str, str] = {}


def attachments_dir() -> Path:
    path = settings.data_path / "attachments"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _ext_of(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""


def _view(row: dict) -> dict:
    return {
        "attachment_id": row["id"],
        "filename": row["filename"],
        "mime": row["mime"],
        "size": int(row["size"]),
        "status": row["status"],
        "conversation_id": row["conversation_id"],
        "session_id": row["session_id"],
    }


async def list_for_conversation(
    conn: AsyncConnection, user_id: str, conversation_id: str
) -> list[dict]:
    rows = await fetch_all(
        conn,
        "SELECT * FROM chat_attachments WHERE user_id=:uid AND conversation_id=:cid "
        "AND status='ready' ORDER BY created_at",
        {"uid": user_id, "cid": conversation_id},
    )
    return [_view(row) for row in rows]


async def conversation_usage(
    conn: AsyncConnection, user_id: str, conversation_id: str
) -> dict:
    """整段对话已占用的额度：已上传（不论是否已发送）的附件数、图片数、总字节。"""
    rows = await fetch_all(
        conn,
        "SELECT ext,size FROM chat_attachments WHERE user_id=:uid AND conversation_id=:cid "
        "AND status IN ('ready','bound')",
        {"uid": user_id, "cid": conversation_id},
    )
    images = sum(1 for row in rows if row["ext"] in IMAGE_EXTS)
    return {
        "files": len(rows),
        "images": images,
        "bytes": sum(int(row["size"] or 0) for row in rows),
    }


async def upload(
    conn: AsyncConnection,
    *,
    user_id: str,
    conversation_id: str,
    session_id: str,
    filename: str,
    mime: str,
    content: bytes,
) -> dict:
    name = (
        filename.replace("\ufeff", "")
        .replace("\u200b", "")
        .strip()
        .replace("\\", "/")
        .split("/")[-1][:180]
        or "附件"
    )
    ext = _ext_of(name)
    if ext not in ALLOWED_EXT:
        fail(415, "UNSUPPORTED_FILE", f"不支持的文件类型：{ext or '未知'}")
    if not content:
        fail(400, "EMPTY_FILE", "文件内容为空")
    if len(content) > MAX_FILE_BYTES:
        fail(413, "FILE_TOO_LARGE", "单个附件不能超过 10 MB")

    usage = await conversation_usage(conn, user_id, conversation_id)
    max_files = max(1, settings.yxt_attachment_files_per_conversation)
    max_images = max(1, settings.yxt_attachment_images_per_conversation)
    if usage["files"] + 1 > max_files:
        fail(
            400,
            "TOO_MANY_ATTACHMENTS",
            f"这段对话最多上传 {max_files} 个附件，目前已用 {usage['files']} 个",
        )
    if ext in IMAGE_EXTS and usage["images"] + 1 > max_images:
        fail(
            400,
            "TOO_MANY_IMAGES",
            f"这段对话最多上传 {max_images} 张图片，目前已用 {usage['images']} 张",
        )
    if usage["bytes"] + len(content) > MAX_CONVERSATION_BYTES:
        fail(413, "SESSION_ATTACHMENTS_TOO_LARGE", "当前对话附件总量不能超过 25 MB")

    attachment_id = new_id()
    (attachments_dir() / f"{attachment_id}.{ext}").write_bytes(content)
    await execute(
        conn,
        "INSERT INTO chat_attachments(id,user_id,conversation_id,session_id,filename,mime,size,ext,"
        "status,created_at) VALUES(:id,:uid,:cid,:sid,:name,:mime,:size,:ext,'ready',:now)",
        {
            "id": attachment_id,
            "uid": user_id,
            "cid": conversation_id,
            "sid": session_id,
            "name": name,
            "mime": mime or "application/octet-stream",
            "size": len(content),
            "ext": ext,
            "now": now_iso(),
        },
    )
    return {
        "attachment_id": attachment_id,
        "filename": name,
        "mime": mime,
        "size": len(content),
        "status": "ready",
        "conversation_id": conversation_id,
        "session_id": session_id,
    }


async def find(conn: AsyncConnection, user_id: str, attachment_id: str) -> dict | None:
    return await fetch_one(
        conn,
        "SELECT * FROM chat_attachments WHERE id=:id AND user_id=:uid",
        {"id": attachment_id, "uid": user_id},
    )


async def list_by_message_ids(
    conn: AsyncConnection, user_id: str, message_ids: list[str]
) -> list[dict]:
    """按消息 id 批量取回挂在其上的附件（上下文压缩时用）。"""
    if not message_ids:
        return []
    marks = ",".join(f":m{i}" for i in range(len(message_ids)))
    params: dict[str, Any] = {f"m{i}": value for i, value in enumerate(message_ids)}
    params["uid"] = user_id
    return await fetch_all(
        conn,
        f"SELECT * FROM chat_attachments WHERE user_id=:uid AND message_id IN ({marks})",
        params,
    )


async def delete(conn: AsyncConnection, user_id: str, attachment_id: str) -> None:
    row = await find(conn, user_id, attachment_id)
    if not row:
        fail(404, "ATTACHMENT_NOT_FOUND", "附件不存在")
    if row["status"] != "ready":
        fail(409, "ATTACHMENT_ALREADY_BOUND", "附件已发送，不能删除")
    await execute(
        conn, "DELETE FROM chat_attachments WHERE id=:id AND user_id=:uid",
        {"id": attachment_id, "uid": user_id},
    )
    (attachments_dir() / f"{row['id']}.{row['ext']}").unlink(missing_ok=True)


async def bind(
    conn: AsyncConnection, user_id: str, attachment_ids: list[str], message_id: str
) -> list[dict]:
    """把附件挂到某条消息上；返回可用于回显的元数据。"""
    result: list[dict] = []
    for attachment_id in attachment_ids:
        row = await find(conn, user_id, attachment_id)
        if not row or row["status"] != "ready":
            fail(400, "INVALID_ATTACHMENT", "附件不存在或已使用")
        await execute(
            conn,
            "UPDATE chat_attachments SET status='bound',message_id=:mid WHERE id=:id",
            {"mid": message_id, "id": attachment_id},
        )
        result.append(
            {
                "attachment_id": row["id"],
                "filename": row["filename"],
                "mime_type": row["mime"],
                "size": int(row["size"]),
                "user_message_id": message_id,
            }
        )
    return result


def extract_text(row: dict) -> str:
    """抽取可读文本供模型参考；不支持的类型返回空串。"""
    path = attachments_dir() / f"{row['id']}.{row['ext']}"
    if not path.is_file():
        return ""
    ext = row["ext"]
    try:
        if ext in ("txt", "md", "csv", "json"):
            return path.read_text("utf-8", "ignore")[:MAX_TEXT_CHARS]
        if ext == "pdf":
            from pypdf import PdfReader

            reader = PdfReader(str(path))
            lines: list[str] = []
            length = 0
            for page in reader.pages:
                text = (page.extract_text() or "").strip()
                if not text:
                    continue
                lines.append(text)
                length += len(text)
                if length >= MAX_TEXT_CHARS:
                    break
            return "\n".join(lines)[:MAX_TEXT_CHARS]
        if ext == "docx":
            from docx import Document

            document = Document(str(path))
            parts = [p.text for p in document.paragraphs if p.text.strip()]
            # 表格内容同样需要给模型看到（方案、名册、清单常放在表里）
            for table in document.tables:
                for row_cells in table.rows:
                    cells = [cell.text.strip() for cell in row_cells.cells]
                    if any(cells):
                        parts.append("\t".join(cells))
            return "\n".join(parts)[:MAX_TEXT_CHARS]
        if ext == "xlsx":
            import io as _io

            from openpyxl import load_workbook

            workbook = load_workbook(_io.BytesIO(path.read_bytes()), read_only=True, data_only=True)
            lines: list[str] = []
            for sheet in workbook.worksheets:
                for values in sheet.iter_rows(values_only=True):
                    lines.append("\t".join("" if cell is None else str(cell) for cell in values))
                    if sum(len(item) for item in lines) > MAX_TEXT_CHARS:
                        break
            workbook.close()
            return "\n".join(lines)[:MAX_TEXT_CHARS]
    except Exception:  # noqa: BLE001 - 抽取失败不影响上传与对话
        return ""
    return ""


def thumbs_dir() -> Path:
    path = settings.data_path / "attachments" / "thumbs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _compress_jpeg(
    raw: bytes, *, max_edge: int = VISION_MAX_EDGE, quality: int = VISION_JPEG_QUALITY
) -> bytes:
    """压成送模型用的小 JPEG：长边 max_edge、透明底转白、EXIF 方向纠正。"""
    import io

    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(raw)) as image:
        image = ImageOps.exif_transpose(image)
        transparent = image.mode in ("RGBA", "LA") or (
            image.mode == "P" and "transparency" in image.info
        )
        if transparent:
            rgba = image.convert("RGBA")
            canvas = Image.new("RGB", rgba.size, (255, 255, 255))
            canvas.paste(rgba, mask=rgba.split()[-1])
            image = canvas
        else:
            image = image.convert("RGB")
        image.thumbnail((max_edge, max_edge), Image.LANCZOS)
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=quality, optimize=True)
        return buffer.getvalue()


def _data_url(jpeg: bytes) -> str:
    import base64

    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


def _cached_data_url(cache_key: str, build) -> str:
    """同一附件重复提问时不重复压缩；进程内再缓存 data URL，省掉重复 base64。"""
    hit = _DATA_URL_CACHE.get(cache_key)
    if hit:
        return hit
    path = thumbs_dir() / f"{cache_key}.jpg"
    jpeg: bytes | None = None
    if path.is_file():
        try:
            jpeg = path.read_bytes()
        except OSError:
            jpeg = None
    if jpeg is None:
        jpeg = build()
        try:
            path.write_bytes(jpeg)
        except OSError:
            pass
    url = _data_url(jpeg)
    if len(_DATA_URL_CACHE) >= 64:
        _DATA_URL_CACHE.clear()
    _DATA_URL_CACHE[cache_key] = url
    return url


def image_data_url(row: dict) -> str:
    """图片附件 → 压缩后的 data URL。"""
    path = attachments_dir() / f"{row['id']}.{row['ext']}"
    if not path.is_file():
        return ""
    key = f"{row['id']}-img-{VISION_MAX_EDGE}"
    try:
        return _cached_data_url(key, lambda: _compress_jpeg(path.read_bytes()))
    except Exception:  # noqa: BLE001 - 压缩失败时退回只给文件名
        return ""


def pdf_page_images(row: dict) -> tuple[list[str], int]:
    """没有文字层的 PDF（扫描件）→ 前几页渲染成压缩图；同时返回总页数。"""
    path = attachments_dir() / f"{row['id']}.{row['ext']}"
    if not path.is_file():
        return [], 0
    urls: list[str] = []
    try:
        import fitz

        with fitz.open(str(path)) as document:
            total = len(document)
            for index in range(min(total, VISION_MAX_PDF_PAGES)):
                key = f"{row['id']}-p{index}-{VISION_MAX_EDGE}"

                def build(page_index: int = index) -> bytes:
                    pixmap = document[page_index].get_pixmap(dpi=VISION_PDF_DPI)
                    return _compress_jpeg(pixmap.tobytes("png"))

                urls.append(_cached_data_url(key, build))
    except Exception:  # noqa: BLE001 - 渲染失败时退回只给文件名
        return [], 0
    return [url for url in urls if url], total


def pdf_total_pages(row: dict) -> int:
    """不渲染，只读页数（用于给前端的“共 N 页”提示）。"""
    path = attachments_dir() / f"{row['id']}.{row['ext']}"
    if not path.is_file():
        return 0
    try:
        import fitz

        with fitz.open(str(path)) as document:
            return len(document)
    except Exception:  # noqa: BLE001
        return 0


def vision_images(row: dict, *, has_text: bool) -> list[str]:
    """该附件需要以图片形式交给模型时，返回压缩后的 data URL 列表。"""
    ext = row["ext"]
    if ext in IMAGE_EXTS:
        url = image_data_url(row)
        return [url] if url else []
    if ext == "pdf" and not has_text:
        urls, _total = pdf_page_images(row)
        return urls
    return []


async def collect_prior(
    conn: AsyncConnection,
    user_id: str,
    conversation_id: str,
    *,
    exclude_ids: list[str],
    text_budget: int = PRIOR_TEXT_BUDGET,
    max_images: int = PRIOR_MAX_IMAGES,
    max_pdf_pages: int = PRIOR_MAX_PDF_PAGES,
) -> list[dict]:
    """本次会话此前上传过的附件，供后续轮次继续参考。

    按时间倒序取，遇到预算用完就停；exclude_ids 是本轮刚上传的附件（已在当轮注入）。
    普通图片与扫描件页图各自限额，避免一个 20 页扫描件把图片名额吃光。
    """
    rows = await fetch_all(
        conn,
        "SELECT * FROM chat_attachments WHERE user_id=:uid AND conversation_id=:cid "
        "AND status IN ('ready','bound') ORDER BY created_at DESC",
        {"uid": user_id, "cid": conversation_id},
    )
    excluded = set(exclude_ids)
    result: list[dict] = []
    text_left = text_budget
    images_left = max_images
    pages_left = max_pdf_pages
    for row in rows:
        if row["id"] in excluded:
            continue
        if text_left <= 0 and images_left <= 0 and pages_left <= 0:
            break
        text = extract_text(row)
        is_pdf = row["ext"] == "pdf"
        images: list[str] = []
        if not text:
            if is_pdf and pages_left > 0:
                images = vision_images(row, has_text=False)[:pages_left]
                pages_left -= len(images)
            elif not is_pdf and images_left > 0:
                images = vision_images(row, has_text=False)[:images_left]
                images_left -= len(images)
        if text:
            text = text[:text_left]
            text_left -= len(text)
        if not text and not images:
            continue
        result.append(
            {
                "filename": row["filename"],
                "text": text,
                "images": images,
                "kind": "pdf" if is_pdf else "image",
                "pagesTotal": pdf_total_pages(row) if images and is_pdf else 0,
            }
        )
    return result
