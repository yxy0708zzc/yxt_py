"""数据库定时备份：docker exec mysqldump → gzip → backups/db/，并按份数轮转。

为什么走 docker exec：
- MySQL 跑在容器 yxt-mysql 里，宿主机不一定装了 mysqldump；
- 用容器内的 mysqldump 能保证版本与服务器一致。

用法：
    python ops/backup_db.py                # 备份一次
    python ops/backup_db.py --keep 30      # 自定义保留份数
    python ops/backup_db.py --list         # 只列出已有备份

定时任务（Windows，每日 03:00）：
    schtasks /Create /TN "YXT-DB-Backup" /SC DAILY /ST 03:00 ^
      /TR "\"<python.exe>\" \"<repo>\\ops\\backup_db.py\"" /F

失败处理：Docker/容器未启动、mysqldump 报错时退出码非 0，并写日志行；不生成半成品文件。
"""

from __future__ import annotations

import argparse
import gzip
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.core.config import settings  # noqa: E402

DEFAULT_CONTAINER = "yxt-mysql"
DEFAULT_KEEP = 14


def parse_db_url(url: str) -> tuple[str, str, str, str, int]:
    match = re.search(r"//([^:]+):([^@]+)@([^:]+):(\d+)/([^?]+)", url or "")
    if not match:
        raise SystemExit(f"无法解析数据库连接串：{url!r}")
    user, password, host, port, database = match.groups()
    return user, password, host, int(port), database


def backup_dir() -> Path:
    path = ROOT / "backups" / "db"
    path.mkdir(parents=True, exist_ok=True)
    return path


def container_running(name: str) -> bool:
    try:
        result = subprocess.run(
            ["docker", "ps", "--filter", f"name={name}", "--format", "{{.Names}}"],
            capture_output=True,
            text=True,
            timeout=20,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return name in (result.stdout or "")


def run_backup(*, container: str, keep: int) -> int:
    user, password, _host, _port, database = parse_db_url(settings.yxt_db_url)
    if not container_running(container):
        print(f"[backup] 容器 {container} 未运行，跳过本次备份", file=sys.stderr)
        return 2

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = backup_dir() / f"{database}-{stamp}.sql.gz"
    command = [
        "docker",
        "exec",
        container,
        "mysqldump",
        f"-u{user}",
        f"-p{password}",
        "--single-transaction",
        "--quick",
        "--default-character-set=utf8mb4",
        "--databases",
        database,
    ]
    try:
        result = subprocess.run(command, capture_output=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired) as error:
        print(f"[backup] 执行 mysqldump 失败：{error}", file=sys.stderr)
        return 1

    if result.returncode != 0 or not result.stdout:
        detail = (result.stderr or b"").decode("utf-8", "ignore")[:400]
        print(f"[backup] mysqldump 返回 {result.returncode}：{detail}", file=sys.stderr)
        return 1

    with gzip.open(target, "wb", compresslevel=6) as handle:
        handle.write(result.stdout)

    size = target.stat().st_size
    print(f"[backup] 已生成 {target.relative_to(ROOT)}（{size / 1024:.1f} KB）")
    prune(keep)
    return 0


def prune(keep: int) -> None:
    keep = max(1, keep)
    files = sorted(backup_dir().glob("*.sql.gz"), key=lambda item: item.stat().st_mtime, reverse=True)
    for stale in files[keep:]:
        try:
            stale.unlink()
            print(f"[backup] 已清理旧备份 {stale.name}")
        except OSError as error:
            print(f"[backup] 清理 {stale.name} 失败：{error}", file=sys.stderr)


def list_backups() -> None:
    files = sorted(backup_dir().glob("*.sql.gz"), key=lambda item: item.stat().st_mtime, reverse=True)
    if not files:
        print("[backup] 还没有备份")
        return
    for item in files:
        stamp = datetime.fromtimestamp(item.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
        print(f"{item.name}\t{stamp}\t{item.stat().st_size / 1024:.1f} KB")


def main() -> None:
    parser = argparse.ArgumentParser(description="MySQL 备份（docker exec mysqldump）")
    parser.add_argument("--container", default=DEFAULT_CONTAINER, help="MySQL 容器名")
    parser.add_argument("--keep", type=int, default=DEFAULT_KEEP, help="保留最近几份")
    parser.add_argument("--list", action="store_true", help="只列出已有备份")
    args = parser.parse_args()

    if args.list:
        list_backups()
        return
    raise SystemExit(run_backup(container=args.container, keep=args.keep))


if __name__ == "__main__":
    main()
