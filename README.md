# 亿心通（Python 全栈版）

社区工作智能体平台。Node 版（`c:\vscode_py\app`）的替代实现：**后端重写为 Python**，
**前端重构为分域结构**，接口契约保持一致。

- 后端：Python 3.13 + FastAPI + SQLAlchemy 2.x（async）
- 数据库：MySQL 8（本地 Docker，`docker-compose.yml`）
- 前端：Vue 3 + Vite + TypeScript
- 模型：任意 OpenAI 兼容接口（`base_url` + `api_key` + `model` 可配，不绑定厂商）
- 范围：**不含语音**（TTS / ASR 不实现）
- 虚拟环境：本项目独立 `.venv`，不与其他项目共用

> 当前状态：**仅搭好目录与职责说明，尚未实现业务逻辑**。

---

## 一、仓库结构

```
app_py/
├── backend/                 后端（Python）
│   ├── main.py              入口：装配路由、中间件、静态托管、CSP
│   ├── schema.sql           建表语句（唯一 DDL 来源）
│   ├── api/                 对外接口（薄层：解析 → 调 service → 返回）
│   │   ├── auth.py          登录 / 改密 / 会话 / 资质 / 后台
│   │   ├── org.py           部门 / 成员 / 邀请码 / 开除
│   │   ├── chat.py          /chat/stream、附件上传
│   │   ├── documents.py     文档列表 / 预览 / 下载
│   │   ├── messages.py      收信 / 已发送 / 发信 / 批量已读与删除 / 附件下载
│   │   └── cases.py         案例库
│   ├── services/            业务逻辑（不依赖 HTTP，可被脚本与测试直接调用）
│   │   ├── accounts.py      账号 / 组织 / 消息（最大的一处）
│   │   └── conversations.py 会话 / 消息持久化 + 上下文压缩（同一域，不拆文件）
│   ├── render/              产物生成（输出适配器，不认识业务）
│   │   ├── generate.py      docx / xlsx / pdf 生成
│   │   └── preview.py       转 HTML 预览（docx / xlsx）
│   ├── ai/                  模型与工具
│   │   ├── base.py          Provider 流式契约
│   │   ├── client.py        OpenAI 兼容客户端（唯一出网入口）
│   │   ├── prompt.py        系统提示词（唯一入口）
│   │   ├── tools.py         工具定义与执行
│   │   └── guides.py        指导文档库
│   ├── core/                基础设施
│   │   ├── config.py        配置（唯一读 .env 的地方）
│   │   ├── db.py            连接池 / 事务 / 行转字典
│   │   ├── security.py      密码 / 会话 / Origin 校验 / 权限
│   │   ├── errors.py        统一错误码
│   │   ├── realtime.py      SSE 帧 / 心跳 / 断线取消
│   │   └── scheduler.py     生成槽 + 排队 + 超时
│   ├── content/guides/      指导文档（5 篇，给模型按需读取）
│
├── frontend/                前端（Vue 3）——一个工程、四个域
│   ├── src/shared/          请求客户端、类型、通用组件、样式令牌、布局
│   ├── src/site/            进入使用之前：首页 / 产品 / 关于 / 联系 / 案例库 / 社区
│   ├── src/app/             进入之后的使用：对话 / 消息 / 组织架构 / 个人信息
│   └── src/manager/         管理员端（平台登录 / 概览 / 建组织）
│
├── tests/                   后端测试（与 backend 同级）
│   ├── conftest.py          临时数据库 / 测试客户端 / 登录夹具
├── tests/                   后端测试（pytest，直连 MySQL，不 mock 数据层）
│   ├── conftest.py          夹具：自建测试账号与组织，结束后清理
│   ├── test_auth.py         登录 / 会话 / 组织树 / 权限
│   ├── test_attachments.py  附件上传 / 列表 / 删除 / 类型限制
│   └── test_manager.py      平台管理员登录与概览
│
├── ops/                     系统运维与数据导入脚本（都不进业务代码）
│   ├── dev.py               本地启动（MySQL + 后端 + 前端）
│   ├── backup_db.py         MySQL 备份（mysqldump + gzip，保留 14 份）
│   ├── import_people.py     批量建号 / 加入组织 / 分配部门（支持 --dry-run）
│   ├── people.example.json  批量导入人员的格式示例
│   ├── import_laws.py       导入法规到法律库（laws 表，支持 --dry-run）
│   ├── import_cases.py      导入案例到案例库（local_cases 表，支持 --dry-run）
│   ├── migrate_sqlite.py    SQLite → MySQL 迁移
│   ├── migrate_columns.py   幂等补列（schema.sql 的 CREATE TABLE 不补列）
│   └── create_admin.py      建入库管理员（引导用，一般不需要）
│
├── data/                    数据目录（不入库）：documents/ 文档归档、attachments/ 附件、tls/ 证书
├── pyproject.toml           依赖与工具配置
├── docker-compose.yml       MySQL 8（utf8mb4 + 时区 + 命名卷）
└── .env.example             环境变量模板
```

---

## 二、分层与依赖方向

后端只允许**单向依赖**，反向引用一律视为设计错误：

```
api  →  services  →  render
              ↘  ai  →  client（唯一出网）
core 被所有层引用，但 core 不认识任何业务
```

| 层 | 只负责 | 不做什么 |
|---|---|---|
| `api` | 解析请求、鉴权、调 service、返回 | 不写 SQL、不写提示词、不做业务判断 |
| `services` | 业务规则、事务、权限 | 不碰 `Request` / `Response`、不管排版 |
| `render` | 版式、字体、表格样式 | 不认识用户、数据库、对话 |
| `ai` | 提示词、工具、模型调用 | 不直接写库（工具通过 services 落库） |
| `core` | 配置、连接、安全、错误、并发 | 不含任何业务概念 |

**为什么 `render` 不放在 `ai/`**：`ai` 管的是"和模型交互"（提示词、工具、调用、流式），
`render` 管的是"把内容变成文件"（版式、字体、表格、分页）。两者没有共同依赖：

- 依赖方向是 `ai/tools → services → render`，`render` 不知道模型的存在；
- 文档在没有模型时也要能生成（批量导出、失败重生成、管理后台）；
- 放一起会让"改字体"和"改提示词"混在一个目录，评审边界也模糊。

一句话：`render` 是输出适配器，业务说"给他一份方案"，排版是另一件事。换排版库只改 `render/`。

---

## 三、前端分域

按**"进入使用之前 / 之后"**切两刀，再抽一层公用件。域内固定 `views/ components/ api.ts`，
域间只能通过 `shared/` 通信，禁止互相 import。

| 域 | 内容 | 登录 |
|---|---|---|
| `site` | 首页、产品、关于、联系、案例库（浏览与详情）、申请使用 | **完全公开**，无登录态依赖 |
| `app` | 对话、消息、组织架构、个人信息 | 进入即登录（`/workspace/**`） |
| `shared` | 请求客户端、类型、通用组件、样式令牌、登录拦截 | 无业务知识 |

### 登录边界（硬规则）

1. **公开可看**：首页、产品、关于、联系我们、案例库列表与详情 —— 不登录也能完整浏览。
2. **申请使用是公开表单**：没有账号时在 `/apply` 直接填写申请（姓名/单位/联系方式），
   管理员开通后拿到账号再登录。**申请不能放在登录之后**，否则没账号的人永远进不去。
3. **登录门槛只在"开始使用"**：只有进入 `/workspace/**` 才要求登录；展示站上不挂"必须登录才能看的页面"。
4. **需要登录的动作不跳页，弹窗登录**：点亮社区、提交联系表单、上传/编辑案例、收藏等，
   点击后弹登录框；登录成功后**原地继续原动作**，不丢用户已填内容。
5. 统一由 `shared` 提供 `requireLogin(action)` 拦截，页面不各写一套；其余场景一律不主动弹窗。

**站点形态**：单个 Vite 工程，`npm run build` 出一个 dist；`/` 归 `site`，`/workspace/**` 归 `app`。
同域名、同服务器、单人维护，分开打包只会多出两套配置与版本对齐成本。

**案例库**：页面在 `site/cases`（列表与详情公开，上传入口弹登录），数据由后端接口提供。
种子数据放 `data/cases/`，导入 MySQL 后**以数据库为准**，`data/` 只是初始来源，不保留第二份真相。

**首页与"使用"分开的原因**：一个给未登录访客、讲究文案与首屏；一个是应用、讲究状态与数据。
混在一起必然出现"首页依赖登录 store"这类耦合。

**旧前端迁移方式**：把 `c:\vscode_py\app\frontend` 整体搬进 `frontend/`，再按上面的域归位、
合并碎片组件，**页面不重写、视觉不改版**，只改结构与依赖方向。

---

## 四、前端路由

**site（公开，无登录态）**

| 路径 | 页面 | 登录 |
|---|---|---|
| `/` | 首页（含「开始使用」入口） | 不需要 |
| `/products` | 产品介绍 | 不需要 |
| `/community` | 社区治理地图 | 浏览不需要；「点亮」弹登录 |
| `/community/stories/:id` | 治理故事 | 不需要 |
| `/cases` | 案例库列表 | 不需要 |
| `/cases/:id` | 案例详情 | 不需要 |
| `/cases/upload` | 上传 / 编辑案例 | 需要（未登录原地弹登录框） |
| `/about` | 关于我们 | 不需要 |
| `/contact` | 联系我们 | 浏览不需要；提交表单弹登录 |
| `/apply` | **申请使用**（申请账号） | **不需要**（未登录必填表单） |

**shared（登录与找回）**

| 路径 | 页面 |
|---|---|
| `/login` | 登录（支持 `?redirect=` 回跳；页底有「没有账号？申请使用」→ `/apply`） |
| `/login/recover-username` | 找回登录名 |
| `/login/recover-password` | 找回密码（`/verify` → `/reset`） |

**app（需登录）**

| 路径 | 页面 |
|---|---|
| `/qualification/apply` | 提交资质审核信息（**账号已开通后的下一步**） |
| `/qualification/status` | 审核状态 |
| `/qualification/rejected` | 审核未通过 |
| `/qualification/edit` | 重新提交资质 |
| `/workspace` | 重定向到 `/workspace/chat` |
| `/workspace/chat` | 对话（默认页） |
| `/workspace/messages` | 消息（顶栏铃铛只弹未读面板，不跳转） |
| `/workspace/messages/:id` | 消息详情 |
| `/workspace/organization` | 组织架构 |
| `/workspace/info` | 个人信息（`?tab=documents / info / password`） |
| `/:pathMatch(.*)*` | 404 |

### 路由守卫

1. 未登录访问 `app` 域 → 跳 `/login?redirect=<原地址>`，**这是全站唯一的整页登录跳转**。
2. `site` 域永不跳登录，只在需要登录的动作处弹窗；登录成功后原地继续原动作。
3. 已登录访问 `/login` → 直接去 `redirect`（无则去 `/workspace/chat`）。
4. **没有账号 → 去 `/register` 提交使用申请**（公开表单，自己设初始密码），管理员审批后开户。
5. 旧链接兼容重定向：`/chat`、`/profile`、`/my/cases`、`/notifications*`、`/organization`、
   `/workspace/info/notifications*`。

---

## 五、维护约定

1. 一个文件一个职责。新增功能先找归属，找不到再加文件。
2. **不设行数硬上限**：文件可以长，只要职责单一、命名能一眼看出干什么；只有当"两件不相干的事挤在同一文件"时才拆。
   长文件用「文件头职责说明 + 分区注释 + 清晰的函数名」保持可读，不靠拆文件解决。
3. 表结构只有 `backend/schema.sql` 一处；改表必须同步迁移脚本。
4. 提示词只有 `ai/prompt.py` 一处；工具描述算提示词，改动需评审。
5. 数据与日志只落 `data/`，代码目录不放运行期文件。
6. 脚本只放 `ops/`，分三类：启动与运维（`dev.py`、`backup_db.py`）、迁移（`migrate_*.py`、`create_admin.py`）、数据导入（`import_people.py`、`import_cases.py`、`import_laws.py`）；
   用法写在脚本自己的说明里，不进本文档。原 `tools/` 目录已并入 `ops/`，不再另开脚本目录。
7. 生产代码里不放演示/假实现；测试需要假 provider 时在 `tests/` 内定义并注入。
8. 视觉以现有站点为准，迁移不改版；颜色、字号、圆角、间距只在 `shared/` 的样式令牌里定义。
9. 上下文压缩是会话流水线的一步（自动执行、模型不可调用），与 `conversations.py` 同居，不放 `ai/tools.py`。
10. 后端测试放根目录 `tests/`（与 `backend/` 同级），`pytest` 在仓库根跑；跨端 e2e 另放 `e2e/`，不混在一起。
11. **账号密码不进代码库**：唯一的引导凭证是 `.env` 里的 `YXT_PLATFORM_ADMIN_*`（平台管理员，不入库）；
    业务账号一律走正式流程，库里只存 argon2 哈希，没有任何预置名单。

---

## 六、与 Node 版的对应关系

| Node 版 | Python 版 |
|---|---|
| `server/backend/app.mjs`（路由 + 编排） | `backend/api/*` + `backend/main.py` |
| `app.mjs` 内 `chat()` + SSE | `backend/api/chat.py` + `core/realtime.py` |
| `frontend/local/account-service.mjs` | `backend/services/accounts.py` |
| `server/backend/documents.mjs` | `backend/render/generate.py` + `preview.py` |
| `server/backend/provider.mjs` | `backend/ai/base.py` + `client.py` |
| `server/backend/tools.mjs` | `backend/ai/tools.py` |
| `server/backend/guides.mjs` | `backend/ai/guides.py` |
| `server/backend/context-manager.mjs` | `backend/services/conversations.py`（压缩部分） |
| `tts-provider.mjs` / `asr-provider.mjs` | 不实现（语音功能砍掉） |
| `dev.mjs` | `backend/main.py` + `ops/dev.py` |

接口契约（路径、字段名、SSE 帧格式、错误码）与 Node 版保持一致，前端切换后端不需要改协议。

---

## 七、从零初始化（正式流程）

系统里**没有任何预置账号**。空库后按下面顺序走：

1. **平台管理员**：`.env` 里的 `YXT_PLATFORM_ADMIN_USERNAME / _PASSWORD`，不入库；打开 `/manage/login` 登录。
2. **建组织**：管理端「组织」→ 填组织名称 + 管理员登录名 + 初始密码。
   提交后同时创建该组织的管理员账号；只建根节点，部门由组织管理员自己加。
3. **组织管理员登录**：用上一步的账号登录普通站点，进入工作区「组织架构」。
4. **发邀请码**：组织架构页下方「邀请码」卡片 → 创建新验证码（8 位，一次性，不设过期）。
   邀请码可累积：新建不影响旧码，列表可按「全部 / 可用 / 已使用」筛选，未使用的可直接删除（真删）。
5. **成员申请**：新成员在 `/register` 填姓名/单位/手机，并**自己设置初始密码**；后端只存 argon2 哈希。
6. **审批开户**：平台管理员在管理端「使用申请」点「通过」（登录名可改）。账号开通后**不属于任何组织**。
7. **加入组织**：成员用邀请码在组织架构页加入 → 状态为「未分配部门」。
8. **分配部门**：组织管理员在目标部门的「人员管理」里添加该成员。
   一人只能在一个部门，调岗需先在原部门「移出」。

清空重来：`docker compose down -v` 删掉数据卷，再跑 `start.bat`（启动时自动重建空表）。

