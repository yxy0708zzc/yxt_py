-- 亿心通 MySQL 8 建表语句（唯一 DDL 来源）
-- 约定：
--   1. 字符集一律 utf8mb4（中文昵称、部门名、案例标题）。
--   2. 时间统一 VARCHAR(32) 存 ISO-8601 UTC 串（2026-11-24T13:52:57.845Z），
--      与前端 payload 里的格式一致，排序按字典序即可。
--   3. 结构化扩展字段用 JSON 类型，避免频繁改表。
--   4. 所有"按用户查"的表都建 (user_id, ...) 索引。

-- ---------- 账号 ----------
CREATE TABLE IF NOT EXISTS users (
  id             VARCHAR(36)  NOT NULL,
  username       VARCHAR(64)  NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  role           VARCHAR(20)  NOT NULL DEFAULT 'user',
  kind           VARCHAR(20)  NOT NULL DEFAULT 'member',
  qualification  VARCHAR(20)  NOT NULL DEFAULT 'unverified',
  community_id   VARCHAR(36)  NULL,
  is_super_admin TINYINT(1)   NOT NULL DEFAULT 0,
  is_enabled     TINYINT(1)   NOT NULL DEFAULT 1,
  permissions    JSON         NULL,
  -- 登录保护：连续失败次数与锁定截止时间（'' = 未锁定）
  failed_attempts INT         NOT NULL DEFAULT 0,
  locked_until   VARCHAR(32)  NOT NULL DEFAULT '',
  created_at     VARCHAR(32)  NOT NULL,
  updated_at     VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash VARCHAR(64) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (token_hash),
  KEY sessions_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 个人信息（姓名 / 电话 / 邮箱 / 地区 / 数据分级），整体存 JSON
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id    VARCHAR(36) NOT NULL,
  payload    JSON        NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 组织 ----------
-- 组织根节点：parent_id IS NULL，且 org_id = 自身 id。
CREATE TABLE IF NOT EXISTS org_units (
  id          VARCHAR(36) NOT NULL,
  org_id      VARCHAR(36) NOT NULL,
  name        VARCHAR(64) NOT NULL,
  parent_id   VARCHAR(36) NULL,
  created_at  VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY org_units_org (org_id),
  KEY org_units_parent (parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 一次性邀请码：可累积，新建不覆盖旧码；被使用后不可再用，未使用的可直接删除。
CREATE TABLE IF NOT EXISTS org_invites (
  code       VARCHAR(32) NOT NULL,
  org_id     VARCHAR(36) NOT NULL,
  created_by VARCHAR(36) NULL,
  created_at VARCHAR(32) NOT NULL,
  used_by    VARCHAR(36) NULL,
  used_at    VARCHAR(32) NULL,
  PRIMARY KEY (code),
  KEY org_invites_org (org_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 一人只能属于一个部门（同一组织内）。组织归属在 org_memberships，
-- 刚加入组织时还没有部门，由管理员在「人员管理」里分配。
CREATE TABLE IF NOT EXISTS org_members (
  unit_id    VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  title      VARCHAR(64) NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (unit_id, user_id),
  UNIQUE KEY org_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS org_memberships (
  org_id     VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  role       VARCHAR(16) NOT NULL DEFAULT 'member',
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (org_id, user_id),
  KEY org_memberships_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 消息中心 ----------
-- sender_id：发件人（NULL 表示系统通知）；batch_id：一次群发共用一个，
-- 「已发送」按 batch_id 聚合，一次群发只显示一条。
CREATE TABLE IF NOT EXISTS messages (
  id          VARCHAR(36)  NOT NULL,
  user_id     VARCHAR(36)  NOT NULL,
  sender_id   VARCHAR(36)  NULL,
  batch_id    VARCHAR(36)  NULL,
  title       VARCHAR(120) NOT NULL,
  body        MEDIUMTEXT   NOT NULL,
  is_read     TINYINT(1)   NOT NULL DEFAULT 0,
  attachments JSON         NULL,
  created_at  VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY messages_user_time (user_id, created_at),
  KEY messages_sender (sender_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 对话 ----------
-- deleted_at 非空 = 用户已删除：界面上不显示、不再参与上下文，但数据保留在库里备查
CREATE TABLE IF NOT EXISTS chat_conversations (
  id         VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  payload    JSON        NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  deleted_at VARCHAR(32) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  KEY chat_conversations_user (user_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_messages (
  id              VARCHAR(36) NOT NULL,
  user_id         VARCHAR(36) NOT NULL,
  conversation_id VARCHAR(36) NOT NULL,
  payload         JSON        NOT NULL,
  created_at      VARCHAR(32) NOT NULL,
  deleted_at      VARCHAR(32) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  KEY chat_messages_conv (user_id, conversation_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 对话项目（文件夹）：同样软删除，删除后会话回到「未归类」
CREATE TABLE IF NOT EXISTS chat_projects (
  id         VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  payload    JSON        NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  deleted_at VARCHAR(32) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  KEY chat_projects_user (user_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 上下文压缩摘要：covered_upto 指向已被压缩到的最后一条消息 id
CREATE TABLE IF NOT EXISTS conversation_digests (
  user_id         VARCHAR(36) NOT NULL,
  conversation_id VARCHAR(36) NOT NULL,
  digest          MEDIUMTEXT  NOT NULL,
  covered_upto    VARCHAR(64) NOT NULL DEFAULT '',
  updated_at      VARCHAR(32) NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 对话附件（用户上传，与生成的文档分开存） ----------
CREATE TABLE IF NOT EXISTS chat_attachments (
  id              VARCHAR(36)  NOT NULL,
  user_id         VARCHAR(36)  NOT NULL,
  conversation_id VARCHAR(36)  NOT NULL,
  session_id      VARCHAR(64)  NOT NULL,
  filename        VARCHAR(255) NOT NULL,
  mime            VARCHAR(120) NOT NULL,
  size            INT          NOT NULL,
  ext             VARCHAR(10)  NOT NULL DEFAULT 'txt',
  status          VARCHAR(16)  NOT NULL DEFAULT 'ready',
  message_id      VARCHAR(36)  NULL,
  created_at      VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY chat_attachments_conv (user_id, conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 文档 ----------
CREATE TABLE IF NOT EXISTS chat_documents (
  id              VARCHAR(36)  NOT NULL,
  user_id         VARCHAR(36)  NOT NULL,
  conversation_id VARCHAR(36)  NOT NULL,
  filename        VARCHAR(255) NOT NULL,
  mime            VARCHAR(120) NOT NULL,
  size            INT          NOT NULL,
  ext             VARCHAR(10)  NOT NULL DEFAULT 'docx',
  created_at      VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY chat_documents_user (user_id, created_at),
  KEY chat_documents_conv (conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 案例大库：只由 ops/import_cases.py 写入，供 AI 与案例库页面读取 ----------
CREATE TABLE IF NOT EXISTS local_cases (
  id         VARCHAR(36)  NOT NULL,
  user_id    VARCHAR(36)  NOT NULL DEFAULT '',
  payload    JSON         NOT NULL,
  source     VARCHAR(200) NOT NULL DEFAULT '',
  status     VARCHAR(20)  NOT NULL DEFAULT 'approved',
  created_at VARCHAR(32)  NOT NULL,
  updated_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY local_cases_status (status),
  KEY local_cases_source (source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 上传库：用户提交的案例，不进 AI，只在「我的案例」里可见 ----------
CREATE TABLE IF NOT EXISTS user_cases (
  id         VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NOT NULL,
  payload    JSON        NOT NULL,
  status     VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY user_cases_user (user_id, updated_at),
  KEY user_cases_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 法律库：法规原文与条文，供 search_laws / read_law 读取 ----------
CREATE TABLE IF NOT EXISTS laws (
  id         VARCHAR(64)  NOT NULL,
  name       VARCHAR(200) NOT NULL,
  category   VARCHAR(40)  NOT NULL DEFAULT '未分类',
  doc_no     VARCHAR(100) NOT NULL DEFAULT '',
  effective  VARCHAR(32)  NOT NULL DEFAULT '',
  scope      VARCHAR(100) NOT NULL DEFAULT '',
  keywords   VARCHAR(300) NOT NULL DEFAULT '',
  content    MEDIUMTEXT   NOT NULL,
  status     VARCHAR(20)  NOT NULL DEFAULT 'active',
  created_at VARCHAR(32)  NOT NULL,
  updated_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY laws_category (category),
  KEY laws_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 申请 / 资质 / 联系 / 点亮 ----------
CREATE TABLE IF NOT EXISTS applications (
  id         VARCHAR(36)  NOT NULL,
  user_id    VARCHAR(36)  NULL,
  payload    JSON         NOT NULL,
  status     VARCHAR(20)  NOT NULL DEFAULT 'pending',
  reason     VARCHAR(255) NULL,
  created_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY applications_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS qualification_requests (
  id          VARCHAR(36)  NOT NULL,
  user_id     VARCHAR(36)  NOT NULL,
  payload     JSON         NOT NULL,
  status      VARCHAR(20)  NOT NULL DEFAULT 'pending',
  reason      VARCHAR(255) NULL,
  created_at  VARCHAR(32)  NOT NULL,
  reviewed_at VARCHAR(32)  NULL,
  PRIMARY KEY (id),
  KEY qualification_requests_user (user_id, created_at),
  KEY qualification_requests_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS contact_submissions (
  id         VARCHAR(36) NOT NULL,
  user_id    VARCHAR(36) NULL,
  payload    JSON        NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS community_lights (
  community_id VARCHAR(36) NOT NULL,
  user_id      VARCHAR(36) NOT NULL,
  created_at   VARCHAR(32) NOT NULL,
  PRIMARY KEY (community_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS guides (
  id           VARCHAR(64)  NOT NULL,
  name         VARCHAR(120) NOT NULL,
  category     VARCHAR(40)  NOT NULL DEFAULT '通用',
  applies_when VARCHAR(255) NOT NULL DEFAULT '',
  keywords     JSON         NULL,
  content      MEDIUMTEXT   NOT NULL,
  enabled      TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at   VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  KEY guides_category (category, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- 插件市场 ----------
-- 只做「声明式插件」：清单里没有任何可执行代码，只有提示词片段、模式名、工具开关和入口链接。
-- 上传只有平台管理员能做；普通用户可以安装、可随时关闭，关掉后 AI 不再注入该插件的内容。
CREATE TABLE IF NOT EXISTS plugins (
  id             VARCHAR(36)  NOT NULL,
  slug           VARCHAR(48)  NOT NULL,
  name           VARCHAR(64)  NOT NULL,
  summary        VARCHAR(200) NOT NULL DEFAULT '',
  category       VARCHAR(40)  NOT NULL DEFAULT '其他',
  icon           VARCHAR(16)  NOT NULL DEFAULT '🧩',
  status         VARCHAR(16)  NOT NULL DEFAULT 'published',
  latest_version VARCHAR(24)  NOT NULL DEFAULT '',
  installs       INT          NOT NULL DEFAULT 0,
  created_at     VARCHAR(32)  NOT NULL,
  updated_at     VARCHAR(32)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY plugins_slug (slug),
  KEY plugins_status (status, category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS plugin_versions (
  plugin_id    VARCHAR(36)  NOT NULL,
  version      VARCHAR(24)  NOT NULL,
  manifest     JSON         NOT NULL,
  package_path VARCHAR(255) NOT NULL DEFAULT '',
  size         INT          NOT NULL DEFAULT 0,
  checksum     VARCHAR(64)  NOT NULL DEFAULT '',
  changelog    VARCHAR(500) NOT NULL DEFAULT '',
  published_at VARCHAR(32)  NOT NULL,
  PRIMARY KEY (plugin_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS plugin_installs (
  id           VARCHAR(36) NOT NULL,
  plugin_id    VARCHAR(36) NOT NULL,
  version      VARCHAR(24) NOT NULL DEFAULT '',
  user_id      VARCHAR(36) NOT NULL,
  enabled      TINYINT(1)  NOT NULL DEFAULT 1,
  installed_at VARCHAR(32) NOT NULL,
  updated_at   VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY plugin_installs_user (user_id, plugin_id),
  KEY plugin_installs_plugin (plugin_id, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
