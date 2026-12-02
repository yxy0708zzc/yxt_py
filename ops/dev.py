"""本地一键启动：MySQL → 后端 → 前端 Vite，Ctrl+C 一起退出。

默认（开发模式）：
    python ops/dev.py                 # MySQL + 后端 :8602（热重载）+ 前端 :5173，并打开浏览器

常用变体：
    python ops/dev.py --backend-only   # 只起后端，访问 :8602 托管的 frontend/dist
    python ops/dev.py --no-reload      # 关闭后端热重载
    python ops/dev.py --build          # 启动前先构建一次前端产物
    python ops/dev.py --no-open        # 不自动打开浏览器
    python ops/dev.py --no-mysql       # 跳过 Docker/MySQL 检查

配置全部来自 backend.core.config.settings（全项目唯一读 .env 的地方）；
TLS 证书配置为空时走 HTTP，非空且文件不存在时自动生成自签证书到 data/tls/
（浏览器首次访问需点「继续前往」）。

双击根目录 dev.bat 等价于 `python ops/dev.py`。
"""

from __future__ import annotations

import argparse
import datetime
import ipaddress
import os
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))  # 让 `python ops/dev.py` 也能 import backend

FRONTEND = ROOT / "frontend"
FRONTEND_PORT = 5173
VENV_PYTHON = (
    ROOT / ".venv" / "Scripts" / "python.exe"
    if os.name == "nt"
    else ROOT / ".venv" / "bin" / "python"
)
MYSQL_CONTAINER = "yxt-mysql"

_stopping = False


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


# ---------------------------------------------------------------- 依赖检查
def npm_command(*args: str) -> list[str]:
    """Windows 上 npm 是 .cmd，必须经 cmd /c 才能被 Popen 执行。"""
    npm = shutil.which("npm") or "npm"
    if os.name == "nt":
        return ["cmd", "/c", npm, *args]
    return [npm, *args]


def wait_port(host: str, port: int, timeout: float, label: str) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as sock:
            sock.settimeout(1.0)
            if sock.connect_ex((host, port)) == 0:
                print(f"      {label} 已就绪（{host}:{port}）")
                return True
        time.sleep(1.5)
    return False


def db_host_port(url: str) -> tuple[str, int]:
    parts = urllib.parse.urlsplit(url)
    return parts.hostname or "127.0.0.1", parts.port or 3306


def docker_desktop_exe() -> Path | None:
    """Docker Desktop 常见安装位置（Program Files 下多一层 Docker 目录）。"""
    candidates = [
        Path(os.environ.get("ProgramFiles") or r"C:\Program Files")
        / "Docker"
        / "Docker"
        / "Docker Desktop.exe",
        Path(os.environ.get("LOCALAPPDATA") or "") / "Docker" / "Docker Desktop.exe",
    ]
    for path in candidates:
        if path.is_file():
            return path
    return None


def docker_available() -> tuple[bool, str]:
    """返回 (是否可用, 失败原因)。"""
    result = subprocess.run(
        ["docker", "info"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode == 0:
        return True, ""
    return False, f"{result.stderr or ''}{result.stdout or ''}".strip()


def ensure_docker() -> bool:
    ok, reason = docker_available()
    if ok:
        return True
    # 低完整性进程无法访问 Docker Desktop 的命名管道
    if "permission denied" in reason.lower():
        print("[1/4] 无法访问 Docker：permission denied")
        print("      当前 Python 进程完整性级别过低（所在目录带 Low 完整性标签），可执行：")
        print(f'        icacls "{ROOT}" /setintegritylevel (OI)(CI)Medium /T')
        return False
    exe = docker_desktop_exe() if os.name == "nt" else None
    if exe is None:
        return False
    print("[1/4] Docker 未运行，正在启动 Docker Desktop（最多等 3 分钟）…")
    subprocess.Popen([str(exe)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 180
    while time.time() < deadline:
        time.sleep(3)
        if docker_available()[0]:
            print("      Docker 已就绪")
            return True
    return False


def mysql_running() -> bool:
    result = subprocess.run(
        [
            "docker",
            "ps",
            "--filter",
            f"name={MYSQL_CONTAINER}",
            "--filter",
            "status=running",
            "--format",
            "{{.Names}}",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return MYSQL_CONTAINER in (result.stdout or "")


def wait_mysql_healthy(timeout: float) -> bool:
    """容器刚起来时端口开放不代表能接受查询，要等 healthcheck 变 healthy。"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        result = subprocess.run(
            [
                "docker",
                "inspect",
                "--format",
                "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
                MYSQL_CONTAINER,
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        status = (result.stdout or "").strip()
        if status == "healthy":
            print("      MySQL 健康检查通过")
            return True
        if status == "none":
            return True
        time.sleep(2)
    return False


def ensure_mysql(url: str) -> bool:
    if not url or url.startswith("sqlite"):
        print("[1/4] 数据库为 SQLite，跳过 MySQL")
        return True

    host, port = db_host_port(url)
    if not ensure_docker():
        print("[1/4] Docker 不可用，请先打开 Docker Desktop 后重试")
        return False

    if mysql_running():
        print("[1/4] MySQL 容器已在运行")
    else:
        print("[1/4] 启动 MySQL 容器…")
        if subprocess.run(["docker", "compose", "up", "-d", "mysql"], cwd=ROOT).returncode != 0:
            print("[1/4] MySQL 启动失败，请查看上面的报错")
            return False

    print("      等待数据库端口…")
    if not wait_port(host, port, 120, "MySQL"):
        print("[1/4] 等待数据库超时")
        return False
    # 首次初始化时端口先开、查询后可用，多等一步 healthcheck
    if not wait_mysql_healthy(120):
        print("      健康检查未通过，仍继续启动后端")
    return True


def ensure_venv() -> bool:
    if VENV_PYTHON.is_file():
        return True
    print("[错误] 未找到虚拟环境 .venv，请先执行：")
    print("        python -m venv .venv")
    print("        .venv\\Scripts\\python.exe -m pip install -r requirements.txt")
    return False


def ensure_frontend_deps() -> bool:
    if (FRONTEND / "node_modules").is_dir():
        return True
    print("[2/4] 安装前端依赖（首次较慢）…")
    if subprocess.run(npm_command("install"), cwd=FRONTEND).returncode != 0:
        print("[2/4] 前端依赖安装失败")
        return False
    return True


def build_frontend() -> bool:
    if not ensure_frontend_deps():
        return False
    print("[2/4] 构建前端产物…")
    return subprocess.run(npm_command("run", "build"), cwd=FRONTEND).returncode == 0


def spawn_frontend(scheme: str, port: int) -> subprocess.Popen:
    print("[2/4] 启动前端 Vite（/api 反代到后端）…")
    # 直接跑 vite.js，避免经 cmd 包装（否则收到控制台事件会弹 "Terminate batch job (Y/N)"）
    vite_entry = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    node = shutil.which("node")
    cmd = (
        [node, str(vite_entry)]
        if vite_entry.is_file() and node
        else npm_command("run", "dev")
    )
    # 独立进程组：后端热重载时控制台信号不会把前端一起带走
    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    return subprocess.Popen(
        cmd,
        cwd=str(FRONTEND),
        env={**os.environ, "YXT_API_TARGET": f"{scheme}://127.0.0.1:{port}"},
        creationflags=creationflags,
    )


def watch_frontend(proc: subprocess.Popen) -> None:
    """前端异常退出时给自己发 SIGINT，让 uvicorn 一起优雅收尾。"""

    def run() -> None:
        code = proc.wait()
        if _stopping:
            return
        print(f"\n[frontend] 已退出（code={code}），正在停止后端…")
        signal.raise_signal(signal.SIGINT)

    threading.Thread(target=run, daemon=True).start()


def stop_frontend(proc: subprocess.Popen | None) -> None:
    global _stopping
    _stopping = True
    if proc is None or proc.poll() is not None:
        return
    print("      停止前端…")
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.terminate()


def open_when_ready(url: str, port: int) -> None:
    def run() -> None:
        if wait_port("127.0.0.1", port, 120, "站点"):
            webbrowser.open(url)

    threading.Thread(target=run, daemon=True).start()


# ---------------------------------------------------------------- 入口
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="本地一键启动：MySQL + 后端 + 前端")
    parser.add_argument("--backend-only", action="store_true", help="只起后端，访问 dist 托管站点")
    parser.add_argument("--no-reload", action="store_true", help="关闭后端热重载")
    parser.add_argument("--build", action="store_true", help="启动前先构建前端产物")
    parser.add_argument("--no-open", action="store_true", help="不自动打开浏览器")
    parser.add_argument("--no-mysql", action="store_true", help="跳过 Docker/MySQL 检查")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    # reload 监视目录、相对路径（data/ 等）都以仓库根为基准
    os.chdir(ROOT)

    from backend.core.config import settings

    port = settings.yxt_port
    secure = bool(settings.yxt_tls_cert and settings.yxt_tls_key)
    scheme = "https" if secure else "http"
    site_url = (
        f"http://localhost:{FRONTEND_PORT}/"
        if not args.backend_only
        else f"{scheme}://localhost:{port}/"
    )

    print("=" * 48)
    print("  亿心通 · 本地启动")
    print("=" * 48)
    print()

    if not ensure_venv():
        sys.exit(1)
    if not args.no_mysql and not ensure_mysql(settings.yxt_db_url):
        sys.exit(1)
    if args.build and not build_frontend():
        sys.exit(1)

    frontend: subprocess.Popen | None = None
    if args.backend_only:
        print("[2/4] 跳过前端 Vite（后端托管 frontend/dist）")
    else:
        if not ensure_frontend_deps():
            sys.exit(1)
        frontend = spawn_frontend(scheme, port)

    ssl_kwargs: dict[str, str] = {}
    if secure:
        cert = Path(settings.yxt_tls_cert)
        key = Path(settings.yxt_tls_key)
        cert = cert if cert.is_absolute() else (ROOT / cert)
        key = key if key.is_absolute() else (ROOT / key)
        ensure_cert(cert, key)
        ssl_kwargs = {"ssl_certfile": str(cert), "ssl_keyfile": str(key)}

    print()
    print("-" * 48)
    if not args.backend_only:
        print(f"  前端（热更新）  {site_url}")
    print(f"  后端 API        {scheme}://localhost:{port}/")
    print("  停止            Ctrl+C")
    print("-" * 48)
    print()

    if not args.no_open:
        open_when_ready(site_url, port if args.backend_only else FRONTEND_PORT)
    if frontend is not None:
        watch_frontend(frontend)

    import uvicorn

    try:
        uvicorn.run(
            "backend.main:app",
            host="0.0.0.0",
            port=port,
            reload=not args.no_reload,
            **ssl_kwargs,
        )
    except KeyboardInterrupt:
        pass
    finally:
        stop_frontend(frontend)


if __name__ == "__main__":
    main()

