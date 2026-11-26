"""本地启动：按 .env 决定 HTTP / HTTPS，必要时生成自签证书。

用法：
    python ops/dev.py            # 默认读 YXT_PORT
    python ops/dev.py --reload   # 开发热重载

自签证书放在 data/tls/，首次启动自动生成（cryptography），浏览器首次访问需点「继续前往」。
"""

from __future__ import annotations

import argparse
import datetime
import ipaddress
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def ensure_cert(cert_path: Path, key_path: Path) -> None:
    if cert_path.is_file() and key_path.is_file():
        return
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    cert_path.parent.mkdir(parents=True, exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=3650))
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.DNSName("localhost"),
                    x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
                    x509.IPAddress(ipaddress.ip_address("::1")),
                ]
            ),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    key_path.write_bytes(
        key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    print(f"已生成自签证书：{cert_path}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reload", action="store_true", help="开发热重载")
    args = parser.parse_args()

    from backend.core.config import settings

    ssl_kwargs = {}
    if settings.yxt_tls_cert and settings.yxt_tls_key:
        cert = Path(settings.yxt_tls_cert)
        key = Path(settings.yxt_tls_key)
        cert = cert if cert.is_absolute() else (ROOT / cert)
        key = key if key.is_absolute() else (ROOT / key)
        ensure_cert(cert, key)
        ssl_kwargs = {"ssl_certfile": str(cert), "ssl_keyfile": str(key)}

    import uvicorn

    scheme = "https" if ssl_kwargs else "http"
    print(f"亿心通后端：{scheme}://localhost:{settings.yxt_port}/")
    uvicorn.run(
        "backend.main:app",
        host="0.0.0.0",
        port=settings.yxt_port,
        reload=args.reload,
        **ssl_kwargs,
    )


if __name__ == "__main__":
    main()

