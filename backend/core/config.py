"""配置：全项目唯一读取环境变量的地方。

- `.env` 放在仓库根（`app_py/.env`），字段名与 `.env.example` 一一对应。
- 业务代码统一 `from backend.core.config import settings`，不直接读 os.environ。
"""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parents[2]  # app_py/


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ---------- 服务 ----------
    yxt_port: int = 8602
    yxt_static_dir: str = "../app/frontend/dist"
    yxt_data_dir: str = "./data"
    # 对外声明的站点版本（仅用于 /api/v1/site/update 回显，不参与部署判断）
    yxt_app_version: str = "0.0.0-local"

    # ---------- 数据库 ----------
    yxt_db_url: str = "mysql+aiomysql://yxt:yxt@127.0.0.1:3306/yixintong?charset=utf8mb4"
    yxt_db_pool_size: int = 10

    # ---------- 模型（任意 OpenAI 兼容接口）----------
    yxt_ai_base_url: str = "https://api.deepseek.com/v1"
    yxt_ai_api_key: str = ""
    yxt_ai_model: str = "deepseek-flash"
    yxt_ai_max_tokens: int = 16384
    yxt_ai_timeout_ms: int = 120000
    yxt_ai_temperature: float = 0.7
    # 单条回答的安全上限（仅防上游异常，不参与正常截断）
    yxt_ai_max_output_chars: int = 32768

    # ---------- 上下文预算与压缩 ----------
    # 模型窗口 1M，这里按 256K token 作为「喂给模型的上下文预算」。
    yxt_context_budget_tokens: int = 262144
    # 用到预算的 75% 就触发压缩，给工具结果与附件留余量。
    yxt_context_compress_ratio: float = 0.75
    # 压缩后保留最近几条原始消息（一问一答算两条）。
    yxt_context_keep_recent: int = 3
    # 压缩摘要的长度上限（一段话）。
    yxt_context_digest_chars: int = 2000
    # 全局第一条消息注入上下文时的字符上限。
    yxt_context_first_chars: int = 4000

    # ---------- 附件额度（按整段对话累计）----------
    yxt_attachment_files_per_conversation: int = 12
    yxt_attachment_images_per_conversation: int = 12

    # ---------- 登录保护 ----------
    yxt_login_max_attempts: int = 5
    yxt_login_lock_minutes: int = 10

    # ---------- 生成槽 ----------
    yxt_chat_concurrency: int = 5
    yxt_chat_queue_limit: int = 15
    yxt_queue_timeout_ms: int = 20000
    yxt_generation_timeout_ms: int = 300000

    # ---------- 会话 ----------
    yxt_session_days: int = 7
    yxt_session_secret: str = ""

    # ---------- 平台管理员（开发者侧，凭据只在 .env，不入库）----------
    yxt_platform_admin_username: str = ""
    yxt_platform_admin_password: str = ""

    # ---------- TLS ----------
    yxt_tls_cert: str = ""
    yxt_tls_key: str = ""

    # ---------- 派生路径 ----------
    @property
    def data_path(self) -> Path:
        path = Path(self.yxt_data_dir)
        return path if path.is_absolute() else (BASE_DIR / path).resolve()

    @property
    def documents_path(self) -> Path:
        return self.data_path / "documents"

    @property
    def cases_path(self) -> Path:
        return self.data_path / "cases"

    @property
    def plugins_path(self) -> Path:
        """插件包（声明式）的落盘目录：data/plugins/<slug>/<version>/。"""
        return self.data_path / "plugins"

    @property
    def static_path(self) -> Path:
        path = Path(self.yxt_static_dir)
        return path if path.is_absolute() else (BASE_DIR / path).resolve()

    @property
    def schema_path(self) -> Path:
        return Path(__file__).resolve().parents[1] / "schema.sql"


settings = Settings()
