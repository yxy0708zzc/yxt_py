"""临时：验证发信带附件（上传 → 发送 → 库内落盘 → 发件人下载）。用完即删。"""

from __future__ import annotations

import io
import secrets
from pathlib import Path

import httpx

BASE = "http://127.0.0.1:8602"
OUT = Path(r"C:\vscode_py\app_py\data\tmp_mail_result.txt")

lines: list[str] = []


def log(message: str) -> None:
    lines.append(str(message))
    OUT.write_text("\n".join(lines), encoding="utf-8")


def make_pdf() -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    pdf.drawString(72, 780, "Mail attachment test 2026-12-08")
    pdf.showPage()
    pdf.save()
    return buffer.getvalue()


def main() -> None:
    with httpx.Client(base_url=BASE, timeout=60.0) as client:
        login = client.post(
            "/api/local-auth/login",
            json={"username": "廖韵涵", "password": "lyh"},
            headers={"Origin": BASE},
        )
        log(f"login: {login.status_code}")
        if login.status_code != 200:
            return

        files = [
            ("file", ("附件测试.pdf", make_pdf(), "application/pdf")),
        ]
        upload = client.post("/api/local-auth/messages/attachments", files=files)
        log(f"upload: {upload.status_code} {upload.text[:200]}")
        if upload.status_code != 200:
            return
        doc_id = upload.json()["attachment_id"]

        bad = client.post(
            "/api/local-auth/messages/attachments",
            files={"file": ("恶意.exe", b"MZ", "application/octet-stream")},
        )
        log(f"unsupported ext: {bad.status_code} {bad.text[:120]}")

        send = client.post(
            "/api/local-auth/messages/send",
            json={
                "deptNames": ["技术组"],
                "subject": "带附件的通知",
                "body": "请查收附件，回执请回复。",
                "attachmentIds": [doc_id],
            },
            headers={"Origin": BASE},
        )
        log(f"send: {send.status_code} {send.text[:300]}")
        if send.status_code != 200:
            return
        batch_id = send.json()["batchId"]

        download = client.get(f"/api/v1/messages/{batch_id}/attachments/{doc_id}")
        log(f"sender download by batch: {download.status_code} {download.headers.get('content-type')} {len(download.content)} bytes")

        mine = client.get("/api/local-auth/messages?box=sent")
        data = mine.json().get("messages") or []
        first = data[0] if data else {}
        log(f"sent list attachments: {first.get('attachments')} recipients={first.get('recipients')}")

        docs = client.get("/api/v1/documents")
        log(f"我的文档里是否混进消息附件: {'message-upload' in docs.text}")


if __name__ == "__main__":
    main()
