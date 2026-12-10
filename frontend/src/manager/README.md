# 管理员端（待实现）

两类管理员，互不重叠：

| 类型 | 是谁 | 凭据 | 入口 |
|---|---|---|---|
| 组织管理员（业务侧） | 组织/公司的最高负责人，现在已有（组织内 role=admin） | 与普通账号相同，存 users 表 | 工作区 |
| 平台管理员（开发者侧） | 系统所有者，全权 | **只在 .env**（`YXT_PLATFORM_ADMIN_*`），不入库 | 登录页「管理员登录」→ `/manage`；已登录用户的账号菜单也有入口 |

本目录规划（尚未实现）：

```
manager/
├── layouts/ManageLayout.vue     独立布局：左侧导航 + 当前管理员
├── api.ts                       只调 /api/manage/**
├── views/
│   ├── LoginView.vue            平台管理员登录
│   ├── DashboardView.vue        概览
│   ├── OrganizationsView.vue    全部组织
│   ├── AccountsView.vue         全部账号
│   ├── ReviewsView.vue          审核中心
│   ├── SystemView.vue           模型参数 / 开关
│   └── AuditView.vue            操作日志
└── components/                  表格、权限选择器、审核卡
```

后端对应 `backend/manager/`：
- `platform_auth.py` 平台管理员身份（.env + 签名 Cookie）
- `api.py` `/api/manage/**` 路由
- 后续：`accounts.py` / `reviews.py` / `stats.py` / `audit.py` / `system.py`
