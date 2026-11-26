"""一次性数据迁移：SQLite（accounts.sqlite）→ MySQL。

步骤：
1. 用 schema.sql 建表。
2. 逐表读取 SQLite（users / sessions / org_units / org_members / org_memberships /
   messages / chat_conversations / chat_messages / chat_documents /
   conversation_digests / local_cases）。
3. 字符串时间原样搬运（都是 ISO 串），JSON 字段校验后写入。
4. 校验：打印每张表两边的行数，任何一张不一致就非零退出。
5. 文档文件：把 .local-data/documents/* 复制到 data/documents/，并核对条数与总大小。

用法：
    python scripts/migrate_sqlite.py --from ..\\app\\frontend\\.local-data\\accounts.sqlite
"""
