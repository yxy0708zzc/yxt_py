import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createResearchArchive } from './research-archive.mjs'
import { hashPasswordSync, newPassword, verifyPassword } from './passwords.mjs'
import { readArchiveAccounts, readArchiveEvents } from './archive-data.mjs'
import { createBackgroundArchive } from './background-archive.mjs'
import { ADMIN_PERMISSIONS, canAdmin, permissionsOf } from './permissions.mjs'
import { json, failure, readJson, validateOrigin, clientIp } from '../../server/backend/protocol.mjs'

const COOKIE = 'yxt_local_session'
const hashToken = (value) => createHash('sha256').update(value).digest('hex')
const hashPassword = hashPasswordSync
const safeUser = ({
  id,
  username,
  role,
  kind,
  qualification = 'unverified',
  community_id = null,
  is_superadmin = 0,
  is_enabled = 1,
  permissions = '[]',
}) => ({ id, username, role, kind, qualification, communityId: community_id,
  isSuperAdmin: role === 'admin' && Boolean(is_superadmin), isEnabled: Boolean(is_enabled),
  permissions: permissionsOf({ role, is_superadmin, permissions }) })
const communityData = JSON.parse(
  readFileSync(new URL('../src/mock/community.mock.json', import.meta.url), 'utf8'),
)
const qualifiedCommunities = communityData.communities.filter(
  (item) => item.verified && item.isPublic,
)
function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
function text(value, max = 100) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}
function password(value) {
  if (typeof value !== 'string' || value.length < 6 || value.length > 128)
    fail(400, '密码需要 6–128 个字符')
  return value
}

/** Local-only service. Never expose this development server to a public network. */
export function createAccountService(dbPath, options = {}) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','admin')), kind TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, account_name TEXT, reason TEXT);
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chat_snapshots(user_id TEXT PRIMARY KEY REFERENCES users(id), payload TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_messages(user_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL, conversation_id TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id,id));
    CREATE TABLE IF NOT EXISTS chat_conversations(user_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(user_id,id));
    CREATE TABLE IF NOT EXISTS user_profiles(user_id TEXT PRIMARY KEY REFERENCES users(id), payload TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS qualification_requests(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), payload TEXT NOT NULL, community_id TEXT, status TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT);
    CREATE TABLE IF NOT EXISTS local_cases(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS community_lights(community_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS contact_submissions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id,request_id));
    CREATE TABLE IF NOT EXISTS research_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), event_type TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE INDEX IF NOT EXISTS chat_context ON chat_messages(user_id,conversation_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS qualification_owner ON qualification_requests(user_id,status);
    CREATE INDEX IF NOT EXISTS cases_owner ON local_cases(user_id);
    CREATE INDEX IF NOT EXISTS events_owner ON research_events(user_id,sequence);
    CREATE TABLE IF NOT EXISTS generation_jobs(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,conversation_id TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,finished_at TEXT,result_json TEXT,input_tokens INTEGER NOT NULL,output_tokens INTEGER NOT NULL DEFAULT 0,reserved_tokens INTEGER NOT NULL,estimated INTEGER NOT NULL DEFAULT 1,provider TEXT NOT NULL,trace_id TEXT,UNIQUE(user_id,request_id));
    CREATE INDEX IF NOT EXISTS generation_owner ON generation_jobs(user_id,sequence DESC);
    CREATE INDEX IF NOT EXISTS generation_daily ON generation_jobs(user_id,created_at);
    CREATE TABLE IF NOT EXISTS org_units(id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT, sort_order INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS org_members(unit_id TEXT NOT NULL, user_id TEXT NOT NULL, title TEXT, created_at TEXT NOT NULL, PRIMARY KEY(unit_id,user_id));
    CREATE INDEX IF NOT EXISTS org_units_parent ON org_units(parent_id,sort_order);
    CREATE INDEX IF NOT EXISTS org_members_unit ON org_members(unit_id);
    CREATE TABLE IF NOT EXISTS orgs(id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS org_memberships(org_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL, PRIMARY KEY(org_id,user_id));
    CREATE INDEX IF NOT EXISTS org_memberships_user ON org_memberships(user_id);
    CREATE TABLE IF NOT EXISTS conversation_digests(user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, digest TEXT NOT NULL, covered_upto TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, PRIMARY KEY(user_id,conversation_id));
  `)
  // 组织归属迁移：老数据（无 org_id）统一归入「幸福社区」，创建者升级为组织管理员
  {
    const unitColumns = db
      .prepare('PRAGMA table_info(org_units)')
      .all()
      .map((item) => item.name)
    if (!unitColumns.includes('org_id')) db.exec('ALTER TABLE org_units ADD COLUMN org_id TEXT')
    const orphan = db.prepare('SELECT COUNT(*) AS n FROM org_units WHERE org_id IS NULL').get().n
    if (orphan > 0) {
      let org = db.prepare("SELECT id FROM orgs WHERE name='幸福社区'").get()
      const orgId = org?.id || randomUUID()
      const now = new Date().toISOString()
      if (!org) db.prepare('INSERT INTO orgs VALUES(?,?,?)').run(orgId, '幸福社区', now)
      db.prepare('UPDATE org_units SET org_id=? WHERE org_id IS NULL').run(orgId)
      const creators = db
        .prepare('SELECT DISTINCT created_by FROM org_units WHERE org_id=?')
        .all(orgId)
      for (const row of creators) {
        db.prepare('INSERT OR IGNORE INTO org_memberships VALUES(?,?,?,?)').run(
          orgId,
          row.created_by,
          'admin',
          now,
        )
      }
    }
  }
  const columns = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((item) => item.name)
  // 站内消息附件：存 JSON 数组 [{ id, filename, ext, size }]，id 指向 chat_documents
  if (!db.prepare('PRAGMA table_info(messages)').all().some((item) => item.name === 'attachments'))
    db.exec("ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'")
  if (!columns.includes('qualification'))
    db.exec(
      "ALTER TABLE users ADD COLUMN qualification TEXT NOT NULL DEFAULT 'unverified'; UPDATE users SET qualification='approved' WHERE role='admin'",
    )
  if (!columns.includes('community_id')) db.exec('ALTER TABLE users ADD COLUMN community_id TEXT')
  if (!columns.includes('is_superadmin')) db.exec('ALTER TABLE users ADD COLUMN is_superadmin INTEGER NOT NULL DEFAULT 0 CHECK(is_superadmin IN (0,1))')
  if (!columns.includes('is_enabled')) db.exec('ALTER TABLE users ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1 CHECK(is_enabled IN (0,1))')
  if (!columns.includes('permissions')) {
    db.exec("ALTER TABLE users ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]'")
    db.prepare("UPDATE users SET permissions=? WHERE role='admin'").run(JSON.stringify(ADMIN_PERMISSIONS))
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS sole_highest_admin ON users(is_superadmin) WHERE is_superadmin=1')
  const statement = (sql) => db.prepare(sql)
  const profileOf = (id) =>
    JSON.parse(
      statement('SELECT payload FROM user_profiles WHERE user_id=?').get(id)?.payload || '{}',
    )
  const userView = (user) => ({ ...safeUser(user), profile: profileOf(user.id) })
  const recordEvent = (id, type, payload) => {
    statement(
      'INSERT INTO research_events(user_id,event_type,payload,created_at) VALUES(?,?,?,?)',
    ).run(id, type, JSON.stringify(payload), new Date().toISOString())
    archive.schedule()
  }
  const archiveAccounts = () => readArchiveAccounts(db)
  const researchRoot = options.researchRoot || join(dirname(dbPath), 'research-data')
  const archive = options.archiveWorker
    ? createBackgroundArchive(dbPath, researchRoot)
    : createResearchArchive(researchRoot, archiveAccounts, (since) => readArchiveEvents(db, since))
  // Backfill metadata for data received before the archive interface was introduced.
  for (const row of statement('SELECT * FROM chat_snapshots').all()) {
    for (const conversation of JSON.parse(row.payload).conversations || []) {
      const { messages: _messages, ...metadata } = conversation
      statement('INSERT OR IGNORE INTO chat_conversations VALUES(?,?,?)').run(
        row.user_id,
        conversation.id,
        JSON.stringify(metadata),
      )
    }
  }
  archive.schedule()
  const rates = new Map()
  const dummySalt = randomBytes(16).toString('hex')
  const dummyHash = hashPassword('not-a-real-password', dummySalt)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function addUser({
    id = randomUUID(),
    username,
    password: secret,
    role = 'user',
    kind = 'demo',
    credentials,
    isSuperAdmin = false,
  }) {
    const name = text(username, 30)
    if (!name) fail(400, '请输入账户名')
    if (statement('SELECT id FROM users WHERE username=?').get(name)) fail(409, '账户名已存在')
    if (!['user', 'admin'].includes(role)) fail(400, '角色不合法')
    if (isSuperAdmin && role !== 'admin') fail(400, '最高管理员必须具有管理员角色')
    const salt = credentials?.salt || randomBytes(16).toString('hex')
    statement(
      'INSERT INTO users(id,username,role,kind,salt,password_hash,qualification,is_superadmin,permissions) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(
      id,
      name,
      role,
      kind,
      salt,
      credentials?.hash || hashPassword(password(secret), salt),
      role === 'admin' ? 'approved' : 'unverified',
      isSuperAdmin ? 1 : 0,
      JSON.stringify(role === 'admin' ? ADMIN_PERMISSIONS : []),
    )
    recordEvent(id, 'account_created', { username: name, role, kind })
    return userView(statement('SELECT * FROM users WHERE id=?').get(id))
  }
  function seed(accounts) {
    // Idempotent: restarting or reinitializing never overwrites a changed password.
    return transaction(() =>
      accounts.map((account) => {
        const existing = statement('SELECT * FROM users WHERE username=?').get(account.username)
        return existing ? safeUser(existing) : addUser(account)
      }),
    )
  }
  function notify(userId, title, body, attachments = []) {
    const list = Array.isArray(attachments)
      ? attachments
          .map((item) => ({
            id: String(item?.id || ''),
            filename: String(item?.filename || ''),
            ext: String(item?.ext || 'docx'),
            size: Number(item?.size) || 0,
          }))
          .filter((item) => item.id && item.filename)
      : []
    statement(
      'INSERT INTO messages(id,user_id,title,body,created_at,attachments) VALUES(?,?,?,?,?,?)',
    ).run(
      randomUUID(),
      userId,
      title,
      body,
      new Date().toISOString(),
      JSON.stringify(list),
    )
  }
  function session(req) {
    const value = req.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1)
    if (!value) return null
    return (
      statement(
        'SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash=? AND expires>? AND users.is_enabled=1',
      ).get(hashToken(value), Date.now()) || null
    )
  }
  function requireUser(req, admin = false) {
    const user = session(req)
    if (!user) fail(401, '请先登录')
    if (admin && user.role !== 'admin') fail(403, '仅管理员可执行此操作')
    if (typeof admin === 'string' && !canAdmin(user, admin)) fail(403, '没有此项管理员权限')
    return user
  }
  function requireHighest(req) {
    const user = requireUser(req, true)
    if (!user.is_superadmin) fail(403, '仅最高管理员吴琪嘉可调整账户权限')
    return user
  }
  function setHighestAdministrator(username) {
    if (username !== '吴琪嘉') fail(400, '最高权限仅保留给吴琪嘉')
    return transaction(() => {
      const user = statement('SELECT * FROM users WHERE username=?').get(username)
      if (!user) fail(404, '请先创建吴琪嘉账户')
      const highest = statement('SELECT id FROM users WHERE is_superadmin=1').get()
      if (highest && highest.id !== user.id) fail(409, '已有其他最高权限账户，未覆盖')
      if (!user.is_superadmin || user.role !== 'admin') {
        statement("UPDATE users SET role='admin',is_superadmin=1,is_enabled=1,permissions=? WHERE id=?").run(JSON.stringify(ADMIN_PERMISSIONS), user.id)
        statement('DELETE FROM sessions WHERE user_id=?').run(user.id)
        recordEvent(user.id, 'highest_administrator_assigned', { username, role: 'admin' })
      }
      return userView(statement('SELECT * FROM users WHERE id=?').get(user.id))
    })
  }
  function requireQualified(req) {
    const user = requireUser(req)
    if (user.qualification !== 'approved') fail(403, '请先提交资质核验，并等待管理员通过')
    return user
  }
  function rateLimit(req, action, limit) {
    const key = `${clientIp(req)}:${action}`
    const now = Date.now()
    for (const [entry, value] of rates) if (value.until < now) rates.delete(entry)
    const rate = rates.get(key) || { count: 0, until: now + 60000 }
    rate.count++
    rates.set(key, rate)
    if (rate.count > limit) fail(429, '操作过于频繁，请一分钟后重试')
  }
  // HTTPS 直连（socket 加密）或反代已终止 TLS（X-Forwarded-Proto）时，Cookie 必须带 Secure。
  function cookieHeader(req, pair, maxAge) {
    const forwarded = String(req.headers['x-forwarded-proto'] || '').toLowerCase()
    const secure = Boolean(req.socket?.encrypted) || forwarded === 'https'
    return `${pair}; HttpOnly; SameSite=Strict; Path=/${secure ? '; Secure' : ''}; Max-Age=${maxAge}`
  }
  const readBody = readJson
  function storeChatRecords(userId, records, now, authoritative = false) {
    for (const { conversation, message } of records) {
      const previous = statement('SELECT payload FROM chat_messages WHERE user_id=? AND id=?').get(
        userId,
        message.id,
      )
      const previousMessage = previous ? JSON.parse(previous.payload) : null
      // A delayed snapshot must not overwrite a newer completed reply.
      if (
        !authoritative &&
        previousMessage &&
        String(message.updatedAt || message.createdAt || '') <
          String(previousMessage.updatedAt || previousMessage.createdAt || '')
      )
        continue
      statement(
        'INSERT INTO chat_conversations VALUES(?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET payload=excluded.payload',
      ).run(userId, conversation.id, JSON.stringify(conversation))
      const payload = JSON.stringify(message)
      if (previous?.payload === payload) continue
      statement(
        'INSERT INTO chat_messages VALUES(?,?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',
      ).run(userId, message.id, conversation.id, payload, now)
      recordEvent(userId, 'chat_message_updated', {
        conversationId: conversation.id,
        conversation,
        message,
      })
    }
  }

  // 组织架构：每个账号属于一个组织（未加入为空），只能看到自己组织的部门树
  function orgMembershipOf(userId) {
    return statement('SELECT org_id, role FROM org_memberships WHERE user_id=?').get(userId)
  }

  // 管辖范围：admin 全组织；manager 为自己所在部门及其下级；member 只读
  function orgScopeOf(userId, membership) {
    const scope = new Set()
    if (!membership) return scope
    if (membership.role === 'admin') {
      for (const row of statement('SELECT id FROM org_units WHERE org_id=?').all(membership.org_id))
        scope.add(row.id)
      return scope
    }
    if (membership.role !== 'manager') return scope
    const affiliated = statement('SELECT unit_id FROM org_members WHERE user_id=?')
      .all(userId)
      .map((row) => statement('SELECT id,org_id FROM org_units WHERE id=?').get(row.unit_id))
      .filter((unit) => unit && unit.org_id === membership.org_id)
    // 还没有加入任何部门时按全组织处理，便于先把部门树搭起来
    if (!affiliated.length) {
      for (const row of statement('SELECT id FROM org_units WHERE org_id=?').all(membership.org_id))
        scope.add(row.id)
      return scope
    }
    for (const unit of affiliated)
      for (const id of orgCollectDescendants(unit.id)) scope.add(id)
    return scope
  }

  function orgTree(user) {
    const membership = orgMembershipOf(user.id)
    if (!membership)
      return { org: null, units: [], members: [], candidates: [], canManage: false, role: null }
    const org = statement('SELECT id,name FROM orgs WHERE id=?').get(membership.org_id)
    const scope = orgScopeOf(user.id, membership)
    const units = statement(
      'SELECT id,name,parent_id,sort_order FROM org_units WHERE org_id=? ORDER BY sort_order, name',
    )
      .all(membership.org_id)
      .map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id || null,
        sortOrder: row.sort_order,
        canManage: scope.has(row.id),
      }))
    const unitIds = units.map((unit) => unit.id)
    const members = unitIds.length
      ? statement(
          `SELECT m.unit_id, m.user_id, m.title, u.username, u.role
             FROM org_members m JOIN users u ON u.id=m.user_id
            WHERE m.unit_id IN (${unitIds.map(() => '?').join(',')})
            ORDER BY m.created_at`,
        )
          .all(...unitIds)
          .map((row) => ({
            unitId: row.unit_id,
            userId: row.user_id,
            username: row.username,
            role: row.role,
            title: row.title || '',
          }))
      : []
    // 候选成员：尚未加入任何组织的账号 + 本组织已有账号
    const candidates = statement(
      `SELECT id, username FROM users
        WHERE is_enabled=1
          AND (id NOT IN (SELECT user_id FROM org_memberships)
               OR id IN (SELECT user_id FROM org_memberships WHERE org_id=?))
        ORDER BY username`,
    ).all(membership.org_id)
    return {
      org,
      units,
      members,
      candidates,
      canManage: scope.size > 0,
      role: membership.role,
    }
  }

  // 按部门批量发送站内消息（AI 工具入口）：递归包含下级部门
  function orgUnitIdsByName(orgId, names) {
    const units = statement('SELECT id,name,parent_id FROM org_units WHERE org_id=?').all(orgId)
    const byParent = new Map()
    for (const unit of units) {
      const key = unit.parent_id || ''
      if (!byParent.has(key)) byParent.set(key, [])
      byParent.get(key).push(unit.id)
    }
    const picked = new Set()
    const departments = new Set()
    for (const raw of names) {
      const name = String(raw || '').trim()
      if (!name) continue
      const hits = units.filter(
        (unit) => unit.name === name || unit.name.includes(name) || name.includes(unit.name),
      )
      for (const unit of hits) {
        departments.add(unit.name)
        const stack = [unit.id]
        while (stack.length) {
          const id = stack.pop()
          if (picked.has(id)) continue
          picked.add(id)
          for (const child of byParent.get(id) || []) stack.push(child)
        }
      }
    }
    return { unitIds: picked, departments: [...departments] }
  }

  function sendUnitMessages({
    userId,
    unitNames = [],
    subject = '',
    body = '',
    dryRun = true,
    attachments = [],
  }) {
    const membership = orgMembershipOf(userId)
    if (!membership) fail(403, '你还没有加入任何组织')
    const title = String(subject || '').trim().slice(0, 60)
    const content = String(body || '').trim().slice(0, 1500)
    if (!title || !content) fail(400, '消息标题和正文不能为空')
    const files = Array.isArray(attachments)
      ? attachments
          .map((item) => ({
            id: String(item?.id || ''),
            filename: String(item?.filename || ''),
            ext: String(item?.ext || 'docx'),
            size: Number(item?.size) || 0,
          }))
          .filter((item) => item.id && item.filename)
          .slice(0, 5)
      : []
    const names = (Array.isArray(unitNames) ? unitNames : [unitNames])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
    if (!names.length) fail(400, '请指定至少一个部门')
    const { unitIds, departments } = orgUnitIdsByName(membership.org_id, names)
    if (!unitIds.size) fail(404, `组织中没有找到部门：${names.join('、')}`)
    // 同一个人可能同时挂在部门和它的下级组里（如「运营部」+「运营组」），
    // DISTINCT 三元组会把人算两次、消息重复投递，这里按人去重并取第一个非空职位。
    const rows = statement(
      `SELECT m.user_id, u.username,
              MAX(TRIM(COALESCE(m.title,''))) AS title
         FROM org_members m JOIN users u ON u.id=m.user_id
        WHERE m.unit_id IN (${[...unitIds].map(() => '?').join(',')}) AND u.is_enabled=1
        GROUP BY m.user_id, u.username
        ORDER BY u.username`,
    ).all(...unitIds)
    const recipients = rows
      .filter((row) => row.user_id !== userId)
      .map((row) => ({
        userId: row.user_id,
        username: row.username,
        title: row.title || '',
        email: profileOf(row.user_id).email || '',
      }))
    if (!recipients.length) fail(409, '这些部门里没有其他可接收消息的成员')
    if (recipients.length > 200) fail(400, `收件人 ${recipients.length} 人，超过单次发送上限 200 人`)
    if (dryRun)
      return {
        ok: true,
        dry_run: true,
        departments,
        total: recipients.length,
        recipients,
        attachments: files,
      }
    const sender = statement('SELECT username FROM users WHERE id=?').get(userId)?.username || '社区工作智能体'
    const payload = `${content}\n\n—— ${sender} · 站内消息`
    transaction(() => {
      for (const person of recipients) notify(person.userId, title, payload, files)
    })
    recordEvent(userId, 'bulk_message_sent', {
      departments,
      total: recipients.length,
      subject: title,
      attachments: files.map((item) => item.filename),
    })
    return { ok: true, dry_run: false, departments, total: recipients.length, attachments: files }
  }

  function requireOrgEditor(req) {
    const user = requireUser(req)
    const membership = orgMembershipOf(user.id)
    if (!membership) fail(403, '你还没有加入任何组织')
    if (membership.role !== 'admin' && membership.role !== 'manager')
      fail(403, '当前角色仅可查看组织架构')
    return {
      user,
      orgId: membership.org_id,
      membership,
      scope: orgScopeOf(user.id, membership),
    }
  }

  function requireOrgScope(req, unitId, action) {
    const context = requireOrgEditor(req)
    if (!context.scope.has(unitId))
      fail(403, `只能${action}自己负责的部门及下级部门`)
    return context
  }

  function orgUnitInOrg(unitId, orgId) {
    return statement('SELECT id,parent_id,org_id FROM org_units WHERE id=?').get(unitId)?.org_id ===
      orgId
      ? statement('SELECT id,parent_id,org_id FROM org_units WHERE id=?').get(unitId)
      : null
  }

  function orgUnitExists(id) {
    return !!statement('SELECT id FROM org_units WHERE id=?').get(id)
  }

  function orgCollectDescendants(rootId) {
    const childrenOf = new Map()
    for (const row of statement('SELECT id,parent_id FROM org_units').all()) {
      const key = row.parent_id || ''
      if (!childrenOf.has(key)) childrenOf.set(key, [])
      childrenOf.get(key).push(row.id)
    }
    const result = []
    const stack = [rootId]
    while (stack.length) {
      const current = stack.pop()
      result.push(current)
      for (const child of childrenOf.get(current) || []) stack.push(child)
    }
    return result
  }

  async function handle(req, res, next) {
    const path = new URL(req.url, 'http://localhost').pathname.replace(
      /^\/api\/v1\/auth\//,
      '/api/local-auth/',
    )
    if (!path.startsWith('/api/local-auth/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const send = (data, status = 200) => {
      json(res, data, status, 'OK', data?.message || '')
    }
    try {
      // Reuse the gateway's Host and Origin checks, including loopback HTTPS proxies.
      validateOrigin(req, res)
      const method = req.method
      if (method === 'GET' && path.endsWith('/admin/archive/status')) {
        requireUser(req, 'viewResearch')
        return send(archive.status())
      }
      if (method === 'GET' && path.endsWith('/admin/archive/account')) {
        requireUser(req, 'viewResearch')
        const id = new URL(req.url, 'http://localhost').searchParams.get('userId')
        const account = archiveAccounts().find((item) => item.account.id === id)
        if (!account) fail(404, '账户不存在')
        return send(account)
      }
      if (method === 'GET' && path.endsWith('/profile')) {
        return send({ profile: profileOf(requireUser(req).id) })
      }
      if (method === 'GET' && path.endsWith('/qualification/me')) {
        const user = requireUser(req)
        return send({
          qualification: user.qualification,
          communityId: user.community_id,
          requests: statement(
            'SELECT * FROM qualification_requests WHERE user_id=? ORDER BY created_at DESC',
          )
            .all(user.id)
            .map(({ payload, ...item }) => ({ ...item, information: JSON.parse(payload) })),
        })
      }
      if (method === 'GET' && path.endsWith('/qualification/communities')) {
        requireUser(req)
        return send({
          communities: qualifiedCommunities.map(({ id, name, regionCode }) => ({
            id,
            name,
            regionCode,
          })),
        })
      }
      if (method === 'GET' && path.endsWith('/admin/qualifications')) {
        requireUser(req, 'reviewQualifications')
        return send({
          requests: statement(
            'SELECT q.*,u.username FROM qualification_requests q JOIN users u ON u.id=q.user_id ORDER BY q.created_at DESC',
          )
            .all()
            .map(({ payload, ...item }) => ({ ...item, information: JSON.parse(payload) })),
        })
      }
      if (method === 'GET' && path.endsWith('/cases/mine')) {
        const user = requireUser(req)
        return send({
          cases: statement('SELECT payload FROM local_cases WHERE user_id=?')
            .all(user.id)
            .map((item) => JSON.parse(item.payload)),
        })
      }
      if (method === 'GET' && path.endsWith('/cases/public')) {
        requireUser(req)
        return send({ cases: statement('SELECT payload FROM local_cases').all().map(row => JSON.parse(row.payload)).filter(item => item.status === 'approved') })
      }
      if (method === 'GET' && path.endsWith('/admin/cases')) {
        requireUser(req, 'reviewCases')
        return send({ cases: statement('SELECT payload FROM local_cases').all().map(row => JSON.parse(row.payload)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)) })
      }
      if (method === 'GET' && path.endsWith('/admin/contacts')) {
        requireUser(req, 'reviewApplications')
        return send({ contacts: statement('SELECT c.id,c.user_id,c.payload,c.created_at,u.username FROM contact_submissions c JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC').all().map(({ payload, ...row }) => ({ ...row, ...JSON.parse(payload) })) })
      }
      if (method === 'GET' && path.endsWith('/community/lights')) {
        requireUser(req)
        return send({
          communityIds: statement('SELECT community_id FROM community_lights')
            .all()
            .map((item) => item.community_id),
        })
      }
      if (method === 'GET' && path.endsWith('/community/me')) {
        const user = requireUser(req),
          place = qualifiedCommunities.find((item) => item.id === user.community_id)
        return send({
          communityId: place?.id || null,
          communityName: place?.name || null,
          regionName:
            communityData.regions.find((region) => region.code === place?.regionCode)?.name || null,
          verified: user.qualification === 'approved' && !!place,
          lit:
            !!place &&
            (!!place.litAt ||
              !!statement('SELECT community_id FROM community_lights WHERE community_id=?').get(
                place.id,
              )),
        })
      }
      if (method === 'GET' && path.endsWith('/chat/snapshot')) {
        const user = requireUser(req)
        const snapshot = statement('SELECT payload FROM chat_snapshots WHERE user_id=?').get(
          user.id,
        )
        return send({ snapshot: snapshot ? JSON.parse(snapshot.payload) : null })
      }
      if (method === 'GET' && path.endsWith('/health'))
        return send({
          ready: true,
          accounts: statement('SELECT count(*) AS count FROM users').get().count,
        })
      // 组织架构（部门树 + 部门成员）：所有登录用户可读，写操作第一版暂不细分权限
      if (method === 'GET' && path.endsWith('/org/tree')) {
        return send(orgTree(requireUser(req)))
      }
      if (method === 'GET' && path.endsWith('/me')) {
        const user = session(req)
        return send({ user: user ? userView(user) : null })
      }
      if (method === 'GET' && path.endsWith('/messages')) {
        const user = requireUser(req)
        return send({
          messages: statement('SELECT * FROM messages WHERE user_id=? ORDER BY created_at DESC')
            .all(user.id)
            .map((item) => ({
              id: item.id,
              title: item.title,
              body: item.body,
              createdAt: item.created_at,
              read: !!item.is_read,
              attachments: (() => {
                try {
                  const list = JSON.parse(item.attachments || '[]')
                  return Array.isArray(list) ? list : []
                } catch {
                  return []
                }
              })(),
            })),
        })
      }
      if (method === 'GET' && path.endsWith('/admin/accounts')) {
        const admin = requireUser(req, true)
        if (!admin.is_superadmin && !['reviewApplications', 'reviewQualifications', 'resetPasswords', 'viewResearch'].some(permission => canAdmin(admin, permission))) fail(403, '没有账户管理相关权限')
        return send({
          users: statement('SELECT * FROM users ORDER BY role,username').all().map(userView),
        })
      }
      if (method === 'GET' && path.endsWith('/admin/applications')) {
        requireUser(req, 'reviewApplications')
        return send({
          applications: statement('SELECT * FROM applications ORDER BY created_at DESC').all(),
        })
      }
      if (method !== 'POST') fail(404, '接口不存在')
      const body = await readBody(
        req,
        path.endsWith('/chat/snapshot') || path.endsWith('/chat/archive')
          ? 5 * 1024 * 1024
          : /\/cases\/(create|update)$/.test(path)
            ? 512 * 1024
            : 16384,
      )
      if (body.ownerId && requireUser(req).id !== body.ownerId)
        fail(409, '登录账户已变化，请重新登录后再操作，原账户数据保持不变')
      if (path.endsWith('/admin/archive/export') || path.endsWith('/admin/archive/cloud/prepare')) {
        requireUser(req, 'viewResearch')
        return send(await archive.flush())
      }
      if (path.endsWith('/admin/archive/cloud/upload')) {
        requireUser(req, 'viewResearch')
        fail(409, '云端上传尚未配置，当前仅保留本地副本与接口')
      }
      if (path.endsWith('/org/units/create')) {
        const { user, orgId, scope } = requireOrgEditor(req)
        const name = text(body.name, 40)
        if (!name) fail(400, '请填写部门名称')
        const parentId = body.parentId ? String(body.parentId) : null
        if (!parentId) fail(403, '根部门由后台创建，前端只能添加下级部门')
        if (!scope.has(parentId)) fail(403, '只能在自己负责的部门下新建部门')
        const parent = orgUnitInOrg(parentId, orgId)
        if (!parent) fail(404, '上级部门不存在')
        const id = randomUUID()
        const now = new Date().toISOString()
        const order = statement(
          "SELECT COALESCE(MAX(sort_order),0)+1 AS next FROM org_units WHERE IFNULL(parent_id,'')=IFNULL(?,'')",
        ).get(parentId).next
        statement(
          'INSERT INTO org_units(id,name,parent_id,sort_order,created_by,created_at,updated_at,org_id) VALUES(?,?,?,?,?,?,?,?)',
        ).run(id, name, parentId, order, user.id, now, now, orgId)
        recordEvent(user.id, 'org_unit_created', { unitId: id, name, parentId, orgId })
        return send(orgTree(user), 201)
      }
      if (path.endsWith('/org/units/update')) {
        const { user, orgId, scope } = requireOrgEditor(req)
        const id = String(body.id || '')
        if (!id || !orgUnitInOrg(id, orgId)) fail(404, '部门不存在')
        if (!scope.has(id)) fail(403, '只能修改自己负责的部门及下级部门')
        const now = new Date().toISOString()
        if (typeof body.name === 'string') {
          const name = text(body.name, 40)
          if (!name) fail(400, '请填写部门名称')
          statement('UPDATE org_units SET name=?, updated_at=? WHERE id=?').run(name, now, id)
        }
        if (body.parentId !== undefined) {
          const parentId = body.parentId ? String(body.parentId) : null
          if (!parentId) fail(403, '不允许把部门移到根一级')
          if (parentId === id) fail(400, '不能把部门移动到自身之下')
          if (!scope.has(parentId)) fail(403, '只能移到自己负责的部门下')
          if (!orgUnitInOrg(parentId, orgId)) fail(404, '上级部门不存在')
          if (orgCollectDescendants(id).includes(parentId))
            fail(400, '不能移动到自己的下级部门')
          statement('UPDATE org_units SET parent_id=?, updated_at=? WHERE id=?').run(
            parentId,
            now,
            id,
          )
        }
        recordEvent(user.id, 'org_unit_updated', { unitId: id })
        return send(orgTree(user))
      }
      if (path.endsWith('/org/units/delete')) {
        const { user, orgId, scope } = requireOrgEditor(req)
        const id = String(body.id || '')
        const unit = id ? orgUnitInOrg(id, orgId) : null
        if (!unit) fail(404, '部门不存在')
        if (!unit.parent_id) fail(403, '根部门请联系后台删除')
        if (!scope.has(id)) fail(403, '只能删除自己负责的部门及下级部门')
        const ids = orgCollectDescendants(id)
        transaction(() => {
          for (const unitId of ids) {
            statement('DELETE FROM org_members WHERE unit_id=?').run(unitId)
            statement('DELETE FROM org_units WHERE id=?').run(unitId)
          }
        })
        recordEvent(user.id, 'org_unit_deleted', { unitId: id, removed: ids.length })
        return send(orgTree(user))
      }
      if (path.endsWith('/org/members/add')) {
        const { user, orgId, scope } = requireOrgEditor(req)
        const unitId = String(body.unitId || '')
        const targetId = String(body.userId || '')
        if (!unitId || !orgUnitInOrg(unitId, orgId)) fail(404, '部门不存在')
        if (!scope.has(unitId)) fail(403, '只能给自己负责的部门加人')
        const target = statement('SELECT id FROM users WHERE id=?').get(targetId)
        if (!target) fail(404, '用户不存在')
        const targetMembership = orgMembershipOf(targetId)
        if (targetMembership && targetMembership.org_id !== orgId)
          fail(409, '该成员已属于其他组织')
        const now = new Date().toISOString()
        transaction(() => {
          if (!targetMembership)
            statement('INSERT OR IGNORE INTO org_memberships VALUES(?,?,?,?)').run(
              orgId,
              targetId,
              'member',
              now,
            )
          statement(
            'INSERT INTO org_members VALUES(?,?,?,?) ON CONFLICT(unit_id,user_id) DO UPDATE SET title=excluded.title',
          ).run(unitId, targetId, text(body.title, 30), now)
        })
        recordEvent(user.id, 'org_member_added', { unitId, userId: targetId })
        return send(orgTree(user), 201)
      }
      if (path.endsWith('/org/members/remove')) {
        const { user, orgId, membership, scope } = requireOrgEditor(req)
        const unitId = String(body.unitId || '')
        const targetId = String(body.userId || '')
        if (!orgUnitInOrg(unitId, orgId)) fail(404, '部门不存在')
        if (!scope.has(unitId)) fail(403, '只能调整自己负责的部门成员')
        if (targetId === user.id) fail(400, '不能把自己移出部门，请联系上级调整')
        const targetMembership = orgMembershipOf(targetId)
        if (targetMembership?.role === 'admin' && membership.role !== 'admin')
          fail(403, '不能移除组织管理员')
        statement('DELETE FROM org_members WHERE unit_id=? AND user_id=?').run(unitId, targetId)
        recordEvent(user.id, 'org_member_removed', { unitId, userId: targetId })
        return send(orgTree(user))
      }
      if (path.endsWith('/profile')) {
        const user = requireUser(req)
        if (body.ownerId && body.ownerId !== user.id) fail(409, '登录账户已变化，请重新登录后保存')
        const profile = Object.fromEntries(
          ['name', 'phone', 'organization', 'email', 'role', 'region', 'dataLevel'].map((key) => [
            key,
            text(body[key], 200),
          ]),
        )
        const previous = profileOf(user.id)
        transaction(() => {
          statement(
            'INSERT INTO user_profiles VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',
          ).run(user.id, JSON.stringify(profile), new Date().toISOString())
          if (
            user.role !== 'admin' &&
            user.qualification === 'approved' &&
            ['name', 'phone', 'organization', 'email'].some((key) => previous[key] !== profile[key])
          ) {
            statement(
              "UPDATE users SET qualification='unverified',community_id=NULL WHERE id=?",
            ).run(user.id)
            notify(
              user.id,
              '资质信息已更新，请重新核验',
              '身份信息发生变化，上传案例和点亮社区需管理员重新核验通过。',
            )
          }
          recordEvent(user.id, 'profile_updated', profile)
        })
        return send({
          profile,
          user: userView(statement('SELECT * FROM users WHERE id=?').get(user.id)),
        })
      }
      if (path.endsWith('/qualification/submit')) {
        const user = requireUser(req)
        const information = Object.fromEntries(
          ['name', 'phone', 'organization', 'email'].map((key) => [key, text(body[key], 200)]),
        )
        if (
          Object.values(information).some((field) => !field) ||
          !/^1\d{10}$/.test(information.phone) ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(information.email)
        )
          fail(400, '请填写完整且有效的核验信息')
        const community = qualifiedCommunities.find((item) => item.id === body.communityId)
        if (!community) fail(400, '请选择待核验绑定的社区')
        if (
          statement(
            "SELECT id FROM qualification_requests WHERE user_id=? AND status='pending'",
          ).get(user.id)
        )
          fail(409, '已有待核验申请，请等待管理员处理')
        transaction(() => {
          const id = randomUUID()
          statement(
            'INSERT INTO qualification_requests(id,user_id,payload,community_id,status,created_at) VALUES(?,?,?,?,?,?)',
          ).run(
            id,
            user.id,
            JSON.stringify(information),
            community.id,
            'pending',
            new Date().toISOString(),
          )
          statement("UPDATE users SET qualification='pending',community_id=NULL WHERE id=?").run(
            user.id,
          )
          const profile = { ...profileOf(user.id), ...information }
          statement(
            'INSERT INTO user_profiles VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',
          ).run(user.id, JSON.stringify(profile), new Date().toISOString())
          for (const admin of statement("SELECT id FROM users WHERE role='admin'").all())
            notify(
              admin.id,
              `${user.username}申请资质核验`,
              '请在消息中心的资质核验区核验身份信息与所属社区。',
            )
          recordEvent(user.id, 'qualification_submitted', {
            id,
            information,
            communityId: community.id,
          })
        })
        return send({
          ok: true,
          user: userView(statement('SELECT * FROM users WHERE id=?').get(user.id)),
        })
      }
      if (path.endsWith('/admin/qualification/review')) {
        const admin = requireUser(req, 'reviewQualifications')
        const request = statement('SELECT * FROM qualification_requests WHERE id=?').get(
          text(body.id),
        )
        if (!request || request.status !== 'pending') fail(409, '申请不存在或已经处理')
        const targetUser = statement('SELECT * FROM users WHERE id=?').get(request.user_id)
        if (targetUser?.role === 'admin' && !admin.is_superadmin) fail(403, '管理员的资质只能由最高管理员审核')
        if (!['approved', 'rejected'].includes(body.status)) fail(400, '核验状态不合法')
        if (body.status === 'approved') {
          const requested = JSON.parse(request.payload),
            currentProfile = profileOf(request.user_id)
          if (
            ['name', 'phone', 'organization', 'email'].some(
              (key) => requested[key] !== currentProfile[key],
            )
          )
            fail(409, '申请后的身份资料已改变，请先不通过旧申请，再让用户重新提交核验')
        }
        const community = qualifiedCommunities.find(
          (item) => item.id === (body.communityId || request.community_id),
        )
        if (body.status === 'approved' && !community) fail(400, '核验通过时必须绑定有效社区')
        transaction(() => {
          statement(
            'UPDATE qualification_requests SET status=?,reason=?,community_id=?,reviewed_at=?,reviewed_by=? WHERE id=?',
          ).run(
            body.status,
            text(body.reason, 500),
            community?.id || request.community_id,
            new Date().toISOString(),
            admin.id,
            request.id,
          )
          statement('UPDATE users SET qualification=?,community_id=? WHERE id=?').run(
            body.status,
            body.status === 'approved' ? community.id : null,
            request.user_id,
          )
          notify(
            request.user_id,
            body.status === 'approved' ? '资质核验已通过' : '资质核验未通过',
            body.status === 'approved'
              ? `已绑定${community.name}，可上传个人案例和点亮本人社区。`
              : text(body.reason, 500) || '请核对信息后重新提交。',
          )
          recordEvent(request.user_id, 'qualification_reviewed', {
            id: request.id,
            status: body.status,
            reason: text(body.reason, 500),
            communityId: body.status === 'approved' ? community.id : null,
            reviewedBy: admin.id,
          })
        })
        return send({ ok: true })
      }
      if (path.endsWith('/community/light')) {
        const user = requireQualified(req)
        const community = qualifiedCommunities.find((item) => item.id === user.community_id)
        if (!community) fail(403, '请先由管理员核验并绑定本人社区')
        if (body.communityId && body.communityId !== community.id)
          fail(403, '只能点亮管理员绑定的本人社区')
        const created =
          !community.litAt &&
          !statement('SELECT community_id FROM community_lights WHERE community_id=?').get(
            community.id,
          )
        if (created)
          transaction(() => {
            statement('INSERT INTO community_lights VALUES(?,?,?)').run(
              community.id,
              user.id,
              new Date().toISOString(),
            )
            recordEvent(user.id, 'community_lit', { communityId: community.id })
          })
        return send({ created })
      }
      if (path.endsWith('/contact/submit')) {
        const user = requireUser(req)
        rateLimit(req, 'contact', 20)
        const limits = { name: 40, organization: 100, phone: 30, email: 100, message: 1000 }
        const information = {}
        for (const [key, max] of Object.entries(limits)) {
          if (typeof body[key] !== 'string' || body[key].length > max) fail(400, '留言字段格式或长度不正确')
          information[key] = body[key].trim()
        }
        if (!information.name || !information.organization || !information.message || !/^[+\d\s()（）-]{5,30}$/.test(information.phone) || (information.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(information.email))) fail(400, '请填写完整姓名、单位、联系电话和留言')
        if (typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(body.requestId)) fail(400, '留言请求编号错误')
        const existing = statement('SELECT id,payload FROM contact_submissions WHERE user_id=? AND request_id=?').get(user.id, body.requestId)
        if (existing) {
          if (existing.payload !== JSON.stringify(information)) fail(409, '同一留言编号不能提交不同内容')
          return send({ ok: true, id: existing.id })
        }
        const id = randomUUID()
        transaction(() => {
          statement('INSERT INTO contact_submissions VALUES(?,?,?,?,?)').run(id, user.id, body.requestId, JSON.stringify(information), new Date().toISOString())
          recordEvent(user.id, 'contact_submitted', { id, ...information })
          for (const admin of statement("SELECT * FROM users WHERE role='admin' AND is_enabled=1").all()) {
            if (canAdmin(admin, 'reviewApplications')) notify(admin.id, `${user.username}提交了联系留言`, '请在消息中心的联系留言区查看并通过提供的联系方式回复。')
          }
        })
        return send({ ok: true, id }, 201)
      }
      if (path.endsWith('/admin/case/review')) {
        const admin = requireUser(req, 'reviewCases')
        const row = statement('SELECT * FROM local_cases WHERE id=?').get(text(body.id))
        if (!row) fail(404, '案例不存在')
        const item = JSON.parse(row.payload)
        if (item.status !== 'pending') fail(409, '案例已经处理，请刷新审核列表')
        if (body.updatedAt !== item.updated_at) fail(409, '案例内容已更新，请刷新后重新核对')
        if (!['approved', 'rejected'].includes(body.status)) fail(400, '案例审核状态错误')
        if (body.status === 'rejected' && !text(body.reason, 500)) fail(400, '请填写驳回意见')
        if (body.status === 'approved' && statement('SELECT qualification FROM users WHERE id=?').get(row.user_id)?.qualification !== 'approved') fail(409, '上传者资质已变化，请先重新核验资质')
        transaction(() => {
          const reviewed = { ...item, status: body.status, reject_reason: body.status === 'rejected' ? text(body.reason, 500) : null, reviewed_at: new Date().toISOString(), reviewed_by: admin.id }
          statement('UPDATE local_cases SET payload=? WHERE id=?').run(JSON.stringify(reviewed), item.id)
          recordEvent(row.user_id, 'case_reviewed', { id: item.id, status: body.status, reason: reviewed.reject_reason, reviewedBy: admin.id })
          notify(row.user_id, `案例${body.status === 'approved' ? '审核已通过' : '审核未通过'}：${item.title.slice(0, 80)}`, body.status === 'approved' ? '您的案例已通过审核，可以在案例库查看。' : text(body.reason, 500))
        })
        return send({ ok: true })
      }
      if (path.endsWith('/cases/create') || path.endsWith('/cases/update')) {
        const user = requireQualified(req),
          payload = body.payload
        if (
          !payload ||
          !text(payload.title, 100) ||
          typeof payload.body !== 'string' ||
          payload.body.trim().length < 200 ||
          payload.body.length > 100000 ||
          !/^\d{6}$/.test(payload.region_code) ||
          !Array.isArray(payload.tags)
        )
          fail(400, '请填写完整案例信息，正文至少 200 字')
        const existing = path.endsWith('/cases/update')
          ? statement('SELECT * FROM local_cases WHERE id=? AND user_id=?').get(
              text(body.id),
              user.id,
            )
          : null
        if (path.endsWith('/cases/update') && !existing) fail(404, '案例不存在或不属于当前账户')
        const old = existing ? JSON.parse(existing.payload) : {},
          id = existing?.id || randomUUID(),
          now = new Date().toISOString()
        const result = {
          ...old,
          ...Object.fromEntries(
            [
              'title',
              'province',
              'city',
              'district',
              'region_code',
              'category',
              'body',
              'benefit',
              'summary_background',
              'summary_approach',
              'summary_outcome',
              'summary_reusable',
              'extra_info',
            ].map((key) => [
              key,
              typeof payload[key] === 'string'
                ? payload[key]
                : key === 'district' || key === 'extra_info'
                  ? null
                  : '',
            ]),
          ),
          tags: payload.tags.filter((tag) => typeof tag === 'string').slice(0, 8),
          id,
          status: 'pending',
          reject_reason: null,
          reviewed_at: null,
          reviewed_by: null,
          source: '用户上传',
          uploader_id: user.id,
          uploader_name: user.username,
          view_count: old.view_count || 0,
          created_at: old.created_at || now,
          updated_at: now,
        }
        transaction(() => {
          statement(
            'INSERT INTO local_cases VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
          ).run(id, user.id, JSON.stringify(result))
          recordEvent(user.id, existing ? 'case_updated' : 'case_uploaded', {
            id,
            title: result.title,
          })
          for (const admin of statement("SELECT * FROM users WHERE role='admin' AND is_enabled=1").all()) {
            if (canAdmin(admin, 'reviewCases')) notify(admin.id, `${user.username}提交案例待审核：${result.title.slice(0, 80)}`, '请在消息中心的个人案例审核区查看正文并审核。')
          }
        })
        return send({ data: result })
      }
      if (path.endsWith('/chat/archive')) {
        const user = requireUser(req)
        if (!Array.isArray(body.records) || body.records.length > 120)
          fail(400, '消息归档格式不正确')
        for (const item of body.records) {
          if (
            !item?.conversation ||
            !text(item.conversation.id) ||
            !item.message ||
            !text(item.message.id) ||
            typeof item.message.content !== 'string' ||
            !['user', 'assistant', 'system'].includes(item.message.role)
          )
            fail(400, '归档消息格式不正确')
          if ('messages' in item.conversation) fail(400, '会话元信息不能包含消息列表')
        }
        transaction(() => storeChatRecords(user.id, body.records, new Date().toISOString()))
        return send({ ok: true })
      }
      if (path.endsWith('/chat/snapshot')) {
        const user = requireUser(req)
        if (body.ownerId && body.ownerId !== user.id)
          fail(409, '登录账户已变化，对话仍保留在原账户，请重新登录')
        if (!Array.isArray(body.conversations) || body.conversations.length > 30)
          fail(400, '对话快照格式不正确')
        for (const conversation of body.conversations) {
          if (
            !conversation ||
            !text(conversation.id) ||
            !Array.isArray(conversation.messages) ||
            conversation.messages.length > 120
          )
            fail(400, '对话内容格式不正确')
          if (
            conversation.messages.some(
              (message) => !message || !text(message.id) || typeof message.content !== 'string',
            )
          )
            fail(400, '消息格式不正确')
        }
        const now = new Date().toISOString()
        transaction(() => {
          statement(
            'INSERT INTO chat_snapshots VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',
          ).run(user.id, JSON.stringify(body), now)
          for (const conversation of body.conversations) {
            const { messages: _messages, ...metadata } = conversation
            statement(
              'INSERT INTO chat_conversations VALUES(?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET payload=excluded.payload',
            ).run(user.id, conversation.id, JSON.stringify(metadata))
            storeChatRecords(
              user.id,
              conversation.messages.map((message) => ({ conversation: metadata, message })),
              now,
            )
          }
        })
        return send({ ok: true })
      }
      if (path.endsWith('/login')) {
        rateLimit(req, 'login', 30)
        const user = statement('SELECT * FROM users WHERE username=?').get(text(body.username, 30))
        const supplied =
          typeof body.password === 'string' && body.password.length <= 128 ? body.password : ''
        if (
          !(await verifyPassword(
            supplied,
            user || { salt: dummySalt, password_hash: dummyHash },
          )) ||
          !user
        )
          fail(401, '登录出错，请确认用户名/密码正确')
        if (!user.is_enabled) fail(403, '账户已停用，请联系管理员')
        // A reset racing with asynchronous verification must invalidate this login too.
        if (
          statement('SELECT password_hash FROM users WHERE id=?').get(user.id)?.password_hash !==
          user.password_hash
        )
          fail(401, '登录出错，请确认用户名/密码正确')
        if (!user.password_hash.startsWith('argon2id:')) {
          const upgraded = await newPassword(supplied)
          if (
            !statement(
              'UPDATE users SET salt=?,password_hash=? WHERE id=? AND password_hash=?',
            ).run(upgraded.salt, upgraded.hash, user.id, user.password_hash).changes
          )
            fail(401, '登录出错，请确认用户名/密码正确')
        }
        const token = randomBytes(32).toString('hex')
        statement('DELETE FROM sessions WHERE expires<=?').run(Date.now())
        statement('INSERT INTO sessions VALUES(?,?,?)').run(
          hashToken(token),
          user.id,
          Date.now() + 12 * 3600000,
        )
        res.setHeader('Set-Cookie', cookieHeader(req, `${COOKIE}=${token}`, 43200))
        return send({ user: userView(statement('SELECT * FROM users WHERE id=?').get(user.id)) })
      }
      if (path.endsWith('/logout')) {
        const token = req.headers.cookie?.match(/(?:^|;\s*)yxt_local_session=([^;]+)/)?.[1]
        if (token) statement('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token))
        res.setHeader('Set-Cookie', cookieHeader(req, `${COOKIE}=`, 0))
        return send({ ok: true })
      }
      if (path.endsWith('/applications') && !path.includes('/admin/')) {
        rateLimit(req, 'apply', 10)
        const fields = ['name', 'organization', 'email', 'phone'].map((key) => text(body[key]))
        if (
          fields.some((field) => !field) ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields[2]) ||
          !/^1\d{10}$/.test(fields[3])
        )
          fail(400, '请填写完整姓名、单位、邮箱和正确的手机号')
        if (
          statement("SELECT id FROM applications WHERE phone=? AND status='pending'").get(fields[3])
        )
          fail(409, '该手机号已有待审核申请，请等待管理员联系')
        transaction(() => {
          const id = randomUUID()
          statement(
            'INSERT INTO applications(id,name,organization,email,phone,created_at) VALUES(?,?,?,?,?,?)',
          ).run(id, ...fields, new Date().toISOString())
          for (const admin of statement("SELECT id FROM users WHERE role='admin'").all())
            notify(
              admin.id,
              `${fields[0]}申请使用亿心通`,
              `${fields[0]}（${fields[1]}）申请使用。请在消息中心的申请审核区查看联系方式并审批。`,
            )
        })
        return send(
          { ok: true, message: '申请已提交给管理员吴琪嘉，审核通过后将联系您发放账户。' },
          201,
        )
      }
      if (path.endsWith('/password')) {
        const user = requireUser(req)
        rateLimit(req, 'password', 20)
        if (
          typeof body.oldPassword !== 'string' ||
          body.oldPassword.length > 128 ||
          !(await verifyPassword(body.oldPassword, user))
        )
          fail(400, '原密码不正确')
        const replacement = await newPassword(password(body.newPassword))
        requireUser(req)
        if (
          statement('SELECT password_hash FROM users WHERE id=?').get(user.id)?.password_hash !==
          user.password_hash
        )
          fail(409, '密码已变化，请重新登录')
        transaction(() => {
          statement('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(
            replacement.salt,
            replacement.hash,
            user.id,
          )
          statement('DELETE FROM sessions WHERE user_id=?').run(user.id)
          recordEvent(user.id, 'password_changed', { changedBy: user.id })
        })
        return send({ ok: true, message: '密码修改成功，请重新登录' })
      }
      if (path.endsWith('/messages/update')) {
        const user = requireUser(req)
        if (
          !['read', 'delete'].includes(body.action) ||
          !Array.isArray(body.ids) ||
          body.ids.length > 500
        )
          fail(400, '操作不合法')
        for (const id of body.ids)
          statement(
            body.action === 'read'
              ? 'UPDATE messages SET is_read=1 WHERE id=? AND user_id=?'
              : 'DELETE FROM messages WHERE id=? AND user_id=?',
          ).run(String(id), user.id)
        return send({ ok: true })
      }
      if (path.endsWith('/admin/reset-password')) {
        const admin = requireUser(req, 'resetPasswords')
        rateLimit(req, 'reset-password', 20)
        const target = statement('SELECT * FROM users WHERE id=?').get(text(body.userId))
        if (!target) fail(404, '账户不存在')
        if (target.id === admin.id) fail(400, '自己的密码请通过修改密码功能更改')
        if (target.role === 'admin' && !admin.is_superadmin) fail(403, '仅最高管理员可重置其他管理员的密码')
        const replacement = await newPassword(password(body.newPassword))
        const currentAdmin = requireUser(req, 'resetPasswords')
        const currentTarget = statement('SELECT * FROM users WHERE id=?').get(target.id)
        if (currentTarget.role === 'admin' && !currentAdmin.is_superadmin) fail(403, '目标账户权限已变化')
        transaction(() => {
          statement('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(
            replacement.salt,
            replacement.hash,
            target.id,
          )
          statement('DELETE FROM sessions WHERE user_id=?').run(target.id)
          recordEvent(target.id, 'password_reset', { resetBy: admin.id })
          notify(
            target.id,
            '管理员已重置您的密码',
            '旧登录会话已失效，请使用管理员发放的新密码登录。',
          )
          notify(admin.id, `已重置${target.username}的密码`, '请通过可靠渠道将新密码交给账户本人。')
        })
        return send({ ok: true })
      }
      if (path.endsWith('/admin/review')) {
        const admin = requireUser(req, 'reviewApplications')
        const application = statement('SELECT * FROM applications WHERE id=?').get(text(body.id))
        if (!application || application.status !== 'pending') fail(409, '申请不存在或已经处理')
        if (!['approved', 'rejected'].includes(body.status)) fail(400, '审核状态不合法')
        const credentials =
          body.status === 'approved' ? await newPassword(password(body.password)) : null
        requireUser(req, 'reviewApplications')
        if (
          statement('SELECT status FROM applications WHERE id=?').get(application.id)?.status !==
          'pending'
        )
          fail(409, '申请已经处理')
        const result = transaction(() => {
          const user =
            body.status === 'approved' ? addUser({ username: body.username, credentials }) : null
          if (user) {
            const profile = {
              name: application.name,
              organization: application.organization,
              email: application.email,
              phone: application.phone,
            }
            statement('INSERT INTO user_profiles VALUES(?,?,?)').run(
              user.id,
              JSON.stringify(profile),
              new Date().toISOString(),
            )
            recordEvent(user.id, 'profile_created', profile)
          }
          statement('UPDATE applications SET status=?,account_name=?,reason=? WHERE id=?').run(
            body.status,
            user?.username || null,
            text(body.reason, 500),
            application.id,
          )
          notify(
            admin.id,
            `${application.name}的申请已${user ? '通过' : '拒绝'}`,
            user
              ? `已发放账户：${user.username}。请通过申请人联系方式交付密码，系统不会保存明文密码。`
              : text(body.reason, 500) || '管理员未通过此申请。',
          )
          return user
        })
        return send({ ok: true, user: result })
      }
      if (path.endsWith('/admin/account-permissions')) {
        const admin = requireHighest(req)
        rateLimit(req, 'permissions', 20)
        const target = statement('SELECT * FROM users WHERE id=?').get(text(body.userId))
        if (!target) fail(404, '账户不存在')
        if (target.is_superadmin || target.id === admin.id) fail(403, '最高管理员不可降级或停用，请在个人设置修改自己的密码')
        if (!['user', 'admin'].includes(body.role) || typeof body.isEnabled !== 'boolean' ||
          !Array.isArray(body.permissions) || body.permissions.length > ADMIN_PERMISSIONS.length ||
          body.permissions.some(value => !ADMIN_PERMISSIONS.includes(value)) ||
          new Set(body.permissions).size !== body.permissions.length || 'isSuperAdmin' in body) fail(400, '账户权限参数不合法')
        const permissions = body.role === 'admin' ? body.permissions : []
        transaction(() => {
          requireHighest(req)
          statement('UPDATE users SET role=?,is_enabled=?,permissions=? WHERE id=?').run(body.role, body.isEnabled ? 1 : 0, JSON.stringify(permissions), target.id)
          statement('DELETE FROM sessions WHERE user_id=?').run(target.id)
          recordEvent(target.id, 'account_permissions_changed', { changedBy: admin.id,
            before: { role: target.role, enabled: Boolean(target.is_enabled), permissions: permissionsOf(target) },
            after: { role: body.role, enabled: body.isEnabled, permissions } })
          notify(target.id, '账户权限已调整', '最高管理员已调整您的账户权限，请重新登录。原有对话与个人资料保持不变。')
        })
        return send({ ok: true, user: userView(statement('SELECT * FROM users WHERE id=?').get(target.id)) })
      }
      fail(404, '接口不存在')
    } catch (error) {
      if (!res.destroyed && !res.writableEnded) failure(res, error)
    }
  }
  return {
    handle,
    seed,
    setHighestAdministrator,
    authenticate: (req, admin = false) => userView(requireUser(req, admin)),
    qualified: (req) => userView(requireQualified(req)),
    db,
    transaction,
    recordInteraction: (userId, conversation, messages) =>
      transaction(() =>
        storeChatRecords(
          userId,
          messages.map((message) => ({ conversation, message })),
          new Date().toISOString(),
          true,
        ),
      ),
    context: (userId, conversationId, excludedIds = []) =>
      statement(
        "SELECT id,payload FROM chat_messages WHERE user_id=? AND conversation_id=? AND json_extract(payload,'$.retracted') IS NOT 1 ORDER BY updated_at DESC LIMIT 20",
      )
        .all(userId, conversationId)
        .filter((row) => !excludedIds.includes(row.id))
        .reverse()
        .map((row) => JSON.parse(row.payload))
        .filter(
          (message) =>
            ['user', 'assistant'].includes(message.role) &&
            message.status !== 'error' &&
            // 已撤回的消息不再进入模型上下文
            !message.retracted,
        )
        .map(({ role, content }) => ({ role, content: String(content).slice(0, 4000) })),
    // 带消息 id 的版本：上下文压缩需要用 id 记录「已压缩到哪里」
    contextRows: (userId, conversationId, excludedIds = []) =>
      statement(
        "SELECT id,payload FROM chat_messages WHERE user_id=? AND conversation_id=? AND json_extract(payload,'$.retracted') IS NOT 1 ORDER BY updated_at DESC LIMIT 20",
      )
        .all(userId, conversationId)
        .filter((row) => !excludedIds.includes(row.id))
        .reverse()
        .map((row) => ({ id: row.id, message: JSON.parse(row.payload) }))
        .filter(
          ({ message }) =>
            ['user', 'assistant'].includes(message.role) &&
            message.status !== 'error' &&
            !message.retracted,
        )
        .map(({ id, message }) => ({
          id,
          role: message.role,
          content: String(message.content ?? '').slice(0, 4000),
        }))
        .filter((row) => row.content.trim()),
    readDigest: (userId, conversationId) => {
      const row = statement(
        'SELECT digest,covered_upto FROM conversation_digests WHERE user_id=? AND conversation_id=?',
      ).get(userId, conversationId)
      return row ? { text: row.digest, coveredUpto: row.covered_upto } : null
    },
    saveDigest: (userId, conversationId, text, coveredUpto) =>
      statement(
        'INSERT INTO conversation_digests(user_id,conversation_id,digest,covered_upto,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,conversation_id) DO UPDATE SET digest=excluded.digest, covered_upto=excluded.covered_upto, updated_at=excluded.updated_at',
      ).run(
        userId,
        conversationId,
        String(text || ''),
        String(coveredUpto || ''),
        new Date().toISOString(),
      ),
    sendUnitMessages,
    close: () => {
      const result = archive.close()
      if (result?.then) return result.finally(() => db.close())
      db.close()
    },
  }
}
