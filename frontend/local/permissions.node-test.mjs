import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBackend } from '../../server/backend/app.mjs'

test('highest admin, delegated permissions, password-only resets and ten isolated ordinary accounts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yxt-permissions-'))
  const backend = createBackend({ dbPath: join(dir, 'accounts.sqlite'), researchRoot: join(dir, 'research'), archiveWorker: false })
  backend.accounts.seed([
    { id: 'wu', username: '吴琪嘉', password: 'Test-Wu-Secret', role: 'admin' },
    { id: 'liao', username: '权限测试管理员', password: 'Test-Liao-Secret', role: 'admin' },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `demo${i + 1}`, username: `演示${i + 1}`, password: '123456', role: 'user', kind: 'demo' })),
  ])
  backend.accounts.setHighestAdministrator('吴琪嘉')
  await new Promise(resolve => backend.server.listen(0, 'localhost', resolve))
  const base = `http://localhost:${backend.server.address().port}`
  async function request(path, body, cookie) {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const auth = (path, body, cookie) => request('/api/local-auth/' + path, body, cookie)
  const login = (username, password) => auth('login', { username, password })
  const permissions = (id, role = 'user', allowed = [], enabled = true) => ({ userId: id, role, permissions: allowed, isEnabled: enabled })
  try {
    const highest = await login('吴琪嘉', 'Test-Wu-Secret'), admin = await login('权限测试管理员', 'Test-Liao-Secret')
    assert.equal(highest.body.user.isSuperAdmin, true)
    assert.equal(admin.body.user.isSuperAdmin, false)
    const demos = []
    for (let i = 1; i <= 10; i++) {
      const demo = await login('演示' + i, '123456')
      assert.equal(demo.status, 200)
      assert.equal(demo.body.user.role, 'user')
      assert.equal(demo.body.user.isSuperAdmin, false)
      assert.deepEqual(demo.body.user.permissions, [])
      assert.equal((await auth('admin/accounts', undefined, demo.cookie)).status, 403)
      assert.equal((await auth('admin/account-permissions', permissions('demo1', 'admin'), demo.cookie)).status, 403)
      assert.equal((await auth('admin/reset-password', { userId: 'liao', newPassword: 'Unauthorized' }, demo.cookie)).status, 403)
      demos.push(demo.cookie)
    }
    for (let i = 1; i <= 2; i++) {
      const profile = { name: '私有资料' + i, organization: '演示单位', phone: '1380000000' + i, email: `demo-${i}@example.test` }
      assert.equal((await auth('profile', profile, demos[i - 1])).status, 200)
      const snapshot = { activeConversationId: 'same-conversation', conversations: [{ id: 'same-conversation', title: '独立对话', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [{ id: 'same-message', role: 'user', content: '仅账户' + i + '可见', createdAt: new Date().toISOString() }] }] }
      assert.equal((await auth('chat/snapshot', snapshot, demos[i - 1])).status, 200)
    }
    assert.equal((await auth('profile', undefined, demos[0])).body.profile.name, '私有资料1')
    const own = await auth('chat/snapshot', undefined, demos[0])
    assert.ok(JSON.stringify(own.body).includes('仅账户1可见'))
    assert.ok(!JSON.stringify(own.body).includes('仅账户2可见'))
    assert.equal((await auth('chat/snapshot', { ownerId: 'demo2', conversations: [] }, demos[0])).status, 409)
    assert.equal((await auth('admin/account-permissions', permissions('demo1', 'admin'), admin.cookie)).status, 403)
    assert.equal((await auth('admin/reset-password', { userId: 'wu', newPassword: 'Unauthorized' }, admin.cookie)).status, 403)
    assert.equal((await auth('admin/reset-password', { userId: 'liao', newPassword: 'Changed-Liao' }, highest.cookie)).status, 200)
    assert.equal((await auth('me', undefined, admin.cookie)).body.user, null)
    assert.equal((await login('权限测试管理员', 'Changed-Liao')).status, 200)
    const oldHash = backend.accounts.db.prepare('SELECT password_hash FROM users WHERE id=?').get('demo2').password_hash
    assert.equal((await auth('admin/account-permissions', permissions('demo2', 'admin', ['reviewQualifications']), highest.cookie)).status, 200)
    assert.equal((await auth('me', undefined, demos[1])).body.user, null)
    const delegated = await login('演示2', '123456')
    assert.equal((await auth('admin/qualifications', undefined, delegated.cookie)).status, 200)
    assert.equal((await auth('admin/applications', undefined, delegated.cookie)).status, 403)
    assert.equal((await auth('admin/archive/status', undefined, delegated.cookie)).status, 403)
    assert.equal((await request('/api/v1/admin/metrics', undefined, delegated.cookie)).status, 403)
    assert.equal((await auth('admin/reset-password', { userId: 'demo1', newPassword: 'Unauthorized' }, delegated.cookie)).status, 403)
    assert.equal(backend.accounts.db.prepare('SELECT password_hash FROM users WHERE id=?').get('demo2').password_hash, oldHash)
    assert.ok(JSON.stringify((await auth('chat/snapshot', undefined, delegated.cookie)).body).includes('仅账户2可见'))
    assert.equal((await auth('admin/account-permissions', permissions('wu', 'user', [], false), highest.cookie)).status, 403)
    assert.equal((await auth('admin/account-permissions', { ...permissions('demo3', 'admin'), isSuperAdmin: true }, highest.cookie)).status, 400)
    assert.equal((await auth('admin/account-permissions', permissions('demo2', 'user', [], false), highest.cookie)).status, 200)
    assert.equal((await login('演示2', '123456')).status, 403)
    assert.equal((await auth('admin/account-permissions', permissions('demo2'), highest.cookie)).status, 200)
    assert.equal((await login('演示2', '123456')).body.user.role, 'user')
    assert.equal((await auth('admin/reset-password', { userId: 'demo1', newPassword: 'Changed-Demo1' }, highest.cookie)).status, 200)
    const changed = await login('演示1', 'Changed-Demo1')
    assert.equal((await auth('profile', undefined, changed.cookie)).body.profile.name, '私有资料1')
    assert.ok(JSON.stringify((await auth('chat/snapshot', undefined, changed.cookie)).body).includes('仅账户1可见'))
    assert.equal(backend.accounts.db.prepare('SELECT count(*) AS n FROM users WHERE is_superadmin=1').get().n, 1)
  } finally {
    await backend.close({ graceMs: 1000 })
    rmSync(dir, { recursive: true, force: true })
  }
})
