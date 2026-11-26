"""管理员功能（平台端 + 组织端）。

平台管理员：凭据只在 .env（YXT_PLATFORM_ADMIN_USERNAME / PASSWORD），**不入库**；
            用签名 Cookie 维持会话，与普通用户的 users 表完全隔离。
组织管理员：就是普通账号 + 组织内 admin 角色，走原有 users/sessions。
"""
