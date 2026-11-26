# 待办清单

> 更新于 2026-11-25。只列**没做完的**，完成即从本文件删掉。
> 约定：新增功能前先说清范围，不擅自加接口／页面。

---

## P0 · 人员与组织

### 1. 权限落库（替换 JSON，3 张表）
- [ ] `roles(id, code, name, scope)` / `role_permissions(role_id, permission_code)` / `user_roles(user_id, role_id, org_id)`
- [ ] 权限码不建表，集中定义在 `backend/core/security.py`（随代码走，不需要 CRUD）
- [ ] 迁移现有 `users.permissions` JSON；保留旧字段一段时间兼容
- [ ] 校验点从 `require_permission(user, "...")` 改为查 `user_roles → role_permissions`

### 2. 组织管理员的账号操作
- [ ] 后端：`/api/local-auth/org/members/{id}/toggle`（停用 / 启用本组织账号）
- [ ] 后端：`/api/local-auth/org/members/{id}/reset-password`
- [ ] 后端：本组织待审列表（资质 / 案例）
- [ ] 前端：组织架构页「全部成员」区增加停用、重置密码入口
- 验收：组织管理员能停用本组成员、能看本组待审；非管理员看不到入口。

### 3. 按需拆权限点（暂缓）
- [ ] 把「加入成员 / 调整部门 / 开除 / 审核」拆成独立权限点，支持按需分配
- 现状：按角色固定（admin / manager / member）+ 部门管辖范围

### 4. 操作日志（暂缓）
- [ ] `audit_logs`：账号创建、邀请码生成/使用、加入组织、开除、启停用、权限变更

---

## P0 · 功能补齐

### 1. 管理端其余页面
- [x] 组织列表与新建组织（含管理员开户）
- [x] 使用申请审批与开户
- [ ] 后端：`GET /api/manage/accounts`（全部账号，含组织 / 职位 / 状态）
- [ ] 后端：`GET /api/manage/reviews`（资质 / 案例待审；账号申请已有）
- [ ] 前端：`manager/views/AccountsView.vue`、`ReviewsView.vue` + 侧边导航
- 验收：平台管理员能在界面完成「看全部账号 → 停用某个账号 → 审核一条资质」。

### 2. 案例库去 mock
- [ ] 后端：公开案例接口（列表分页 / 搜索 / 分类、分类计数、地区统计、详情，游客可读）
- [ ] 把 `frontend/src/shared/mock/cases.mock.json` 的 28 条导入 `local_cases`（`status='approved'`，一次性脚本）
- [ ] 前端：`shared/api/cases.ts` 删除 mock provider，统一走 HTTP
- [ ] 前端：单测同步调整
- 验收：删掉 mock 目录后，案例列表 / 详情 / 筛选全部正常，数据来自 MySQL。

### 3. 资质与案例上传闭环
- [ ] 资质提交后管理员审核 → 用户 `qualification=approved`
- [ ] 上传案例仅在资质通过后可用（后端已限制，前端需给出引导）
- 验收：新账号走完「申请 → 开通 → 资质 → 上传案例」。

---

## P1 · 一致性问题

- [ ] 三个历史接口 404/405：`/api/v1/site/update`、`/api/v1/chat/tts/capability`、`/api/local-auth/chat/snapshot`
      → 二选一：补极简 stub，或前端删掉这些调用
- [ ] 联系表单断链：站点 `ContactView` 提交与 `admin/contacts` 后端都没有实现（`contact_submissions` 表建了但无人用）
- [ ] `index.html` 兜底浮层里的吉祥物用的是 `/src/assets/...`，构建产物里不存在，每次加载都会有一条图片 404
- [ ] 登录页文案「本地演示数据仅保存在这台电脑」已过时（数据在 MySQL）

---

## P2 · 工程质量

- [ ] 后端测试补足：SSE 对话流、文档生成/下载/越权、附件绑定、批量发送按人去重（当前 12 项偏少）
- [ ] 文档产物版式对比：docx / xlsx / pdf 与旧版逐项比对（字体、行距、页边距、表格）
- [ ] 后端日志落文件（当前只输出到控制台），便于排查

---

## P3 · 部署与运维（暂缓）

- [ ] Dockerfile（多阶段）+ `docker-compose.prod.yml` + `.dockerignore`
- [ ] 开机自启（Windows 服务 / NSSM，或 Linux systemd）
- [ ] 备份脚本：`mysqldump` + `data/` 打包

---

## 待决策

1. 案例库走「补真接口」还是「先只读列表」。
2. 生产 HTTPS 方案（自签 / Caddy / 云负载均衡）。
3. 是否支持一人同时属于多个组织（当前不支持，`org_memberships` 有 `UNIQUE(user_id)`）。
