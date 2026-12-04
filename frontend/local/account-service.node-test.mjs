import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { createAccountService } from './account-service.mjs'

test('local accounts: authentication, approvals, authorization, passwords and persistence', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'yxt-accounts-test-'))
  const path = join(directory, 'accounts.sqlite')
  let service = createAccountService(path)
  const seeds = [
    {
      id: 'admin',
      username: 'Admin test',
      password: 'Admin-secret-7',
      role: 'admin',
      kind: 'admin',
    },
    ...[1, 2, 3].map((i) => ({
      id: `demo${i}`,
      username: `Demo ${i}`,
      password: 'Test-secret-6',
      kind: 'demo',
    })),
    { id: 'test', username: 'Test', password: 'Test-secret-6', kind: 'test' },
  ]
  service.seed(seeds)
  const server = createServer((req, res) => {
    void service.handle(req, res, () => {
      res.statusCode = 404
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  async function request(endpoint, body, cookie, extraHeaders = {}) {
    const response = await fetch(`${base}/api/local-auth/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    }
  }
  try {
    assert.equal((await request('health')).body.accounts, 5)
    assert.equal((await request('admin/accounts')).status, 401)
    assert.equal(
      (await request('login', { username: 'Admin test', password: 'incorrect' })).status,
      401,
    )
    assert.equal(
      (await request('login', { username: 'missing', password: 'incorrect' })).status,
      401,
    )
    const admin = (await request('login', { username: 'Admin test', password: 'Admin-secret-7' }))
      .cookie
    assert.ok(admin)
    for (const seed of seeds)
      assert.equal(
        (await request('login', { username: seed.username, password: seed.password })).status,
        200,
      )
    const demo = (await request('login', { username: 'Demo 1', password: 'Test-secret-6' })).cookie
    const snapshot = {
      activeConversationId: 'conversation1',
      conversations: [
        { id: 'conversation1', messages: [{ id: 'message1', content: 'Local test chat' }] },
      ],
    }
    assert.equal((await request('chat/snapshot', snapshot)).status, 401)
    assert.equal((await request('chat/snapshot', snapshot, demo)).status, 200)
    assert.deepEqual((await request('chat/snapshot', undefined, demo)).body.snapshot, snapshot)
    assert.equal((await request('chat/snapshot', undefined, admin)).body.snapshot, null)
    assert.equal((await request('admin/accounts', undefined, demo)).status, 403)
    assert.equal(
      (
        await request(
          'admin/reset-password',
          { userId: 'admin', newPassword: 'stolen-secret' },
          demo,
        )
      ).status,
      403,
    )
    assert.equal(
      (await request('admin/accounts', undefined, 'yxt_local_session=forged')).status,
      401,
    )
    assert.equal(
      (await request('login', {}, undefined, { Origin: 'https://attacker.example' })).status,
      403,
    )
    const reboundStatus = await new Promise((resolve, reject) => {
      const req = httpRequest(
        `${base}/api/local-auth/me`,
        { headers: { Host: 'attacker.example' } },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(reboundStatus, 403)
    const application = {
      name: 'Applicant',
      organization: 'University',
      email: 'test@example.com',
      phone: '13800000001',
    }
    assert.equal((await request('applications', application)).status, 201)
    assert.equal((await request('applications', application)).status, 409)
    const pending = (await request('admin/applications', undefined, admin)).body.applications[0]
    assert.equal(
      (
        await request(
          'admin/review',
          {
            id: pending.id,
            status: 'approved',
            username: 'Applicant demo',
            password: 'New-secret-6',
          },
          demo,
        )
      ).status,
      403,
    )
    assert.equal(
      (
        await request(
          'admin/review',
          { id: pending.id, status: 'approved', username: 'Demo 1', password: 'New-secret-6' },
          admin,
        )
      ).status,
      409,
    )
    assert.equal(
      (await request('admin/applications', undefined, admin)).body.applications[0].status,
      'pending',
    )
    assert.equal(
      (
        await request(
          'admin/review',
          {
            id: pending.id,
            status: 'approved',
            username: 'Applicant demo',
            password: 'New-secret-6',
          },
          admin,
        )
      ).status,
      200,
    )
    assert.equal(
      (await request('admin/review', { id: pending.id, status: 'rejected' }, admin)).status,
      409,
    )
    assert.equal(
      (await request('login', { username: 'Applicant demo', password: 'New-secret-6' })).status,
      200,
    )
    assert.equal(
      (await request('applications', { ...application, name: 'Rejected', phone: '13800000002' }))
        .status,
      201,
    )
    const rejected = (await request('admin/applications', undefined, admin)).body.applications.find(
      (item) => item.name === 'Rejected',
    )
    assert.equal(
      (
        await request(
          'admin/review',
          { id: rejected.id, status: 'rejected', reason: 'Not eligible' },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await request('health')).body.accounts, 6)
    const messages = (await request('messages', undefined, admin)).body.messages
    assert.ok(messages.some((item) => item.title.includes('Applicant')))
    assert.equal((await request('messages', undefined, demo)).body.messages.length, 0)
    await request('messages/update', { action: 'delete', ids: [messages[0].id] }, demo)
    assert.equal(
      (await request('messages', undefined, admin)).body.messages.length,
      messages.length,
    )
    assert.equal(
      (await request('password', { oldPassword: 'wrong', newPassword: 'Changed-secret-6' }, demo))
        .status,
      400,
    )
    assert.equal(
      (
        await request(
          'password',
          { oldPassword: 'Test-secret-6', newPassword: 'Changed-secret-6' },
          demo,
        )
      ).status,
      200,
    )
    assert.equal((await request('me', undefined, demo)).body.user, null)
    assert.equal(
      (await request('login', { username: 'Demo 1', password: 'Test-secret-6' })).status,
      401,
    )
    const changed = (await request('login', { username: 'Demo 1', password: 'Changed-secret-6' }))
      .cookie
    assert.ok(changed)
    assert.equal(
      (
        await request(
          'admin/reset-password',
          { userId: 'demo1', newPassword: 'Reset-secret-6' },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await request('me', undefined, changed)).body.user, null)
    const reset = (await request('login', { username: 'Demo 1', password: 'Reset-secret-6' }))
      .cookie
    assert.ok(reset)
    service.close()
    service = createAccountService(path)
    service.seed(seeds)
    assert.deepEqual((await request('chat/snapshot', undefined, reset)).body.snapshot, snapshot)
    assert.equal((await request('me', undefined, reset)).body.user.username, 'Demo 1')
    assert.equal(
      (await request('login', { username: 'Demo 1', password: 'Reset-secret-6' })).status,
      200,
    )
    assert.equal(
      (await request('admin/applications', undefined, admin)).body.applications.length,
      2,
    )
    await request('logout', {}, reset)
    assert.equal((await request('me', undefined, reset)).body.user, null)
    assert.ok(!readFileSync(path).includes(Buffer.from('Admin-secret-7')))
    assert.ok(!readFileSync(path).includes(Buffer.from('Reset-secret-6')))
  } finally {
    await new Promise((resolve) => server.close(resolve))
    service.close()
    const target = relative(tmpdir(), directory)
    assert.ok(
      target.startsWith('yxt-accounts-test-') && !target.includes('..') && !isAbsolute(target),
    )
    rmSync(directory, { recursive: true, force: true }) // Exact mkdtemp test directory only.
  }
})

test('qualification gates, private complete archives, password-only resets and local cloud copy', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'yxt-research-test-'))
  const path = join(directory, 'database', 'accounts.sqlite')
  const researchRoot = join(directory, 'external-data')
  let service = createAccountService(path, { researchRoot })
  service.seed([
    {
      id: 'admin',
      username: 'Research admin',
      password: 'Admin-test-secret',
      role: 'admin',
      kind: 'admin',
    },
    { id: 'owner', username: 'Research user', password: 'Original-test-secret', kind: 'demo' },
    { id: 'other', username: 'Other user', password: 'Other-test-secret', kind: 'test' },
  ])
  const server = createServer((req, res) => {
    void service.handle(req, res, () => {
      res.statusCode = 404
      res.end('{}')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/api/local-auth/`
  async function request(endpoint, body, cookie) {
    const response = await fetch(base + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    }
  }
  const readJson = (name) => JSON.parse(readFileSync(name, 'utf8'))
  try {
    const admin = (
      await request('login', { username: 'Research admin', password: 'Admin-test-secret' })
    ).cookie
    const owner = (
      await request('login', { username: 'Research user', password: 'Original-test-secret' })
    ).cookie
    const other = (
      await request('login', { username: 'Other user', password: 'Other-test-secret' })
    ).cookie
    assert.ok(admin && owner && other)
    assert.equal((await request('admin/archive/status')).status, 401)
    assert.equal((await request('admin/archive/status', undefined, owner)).status, 403)
    assert.equal(
      (await request('admin/archive/account?userId=other', undefined, owner)).status,
      403,
    )
    assert.equal((await request('admin/archive/export', {}, other)).status, 403)
    assert.equal((await request('admin/archive/cloud/prepare', {}, other)).status, 403)
    assert.equal((await request('admin/qualifications', undefined, owner)).status, 403)
    assert.equal((await request('me', undefined, owner)).body.user.qualification, 'unverified')
    const casePayload = {
      title: 'A private test case',
      province: '北京市',
      city: '市辖区',
      district: '海淀区',
      region_code: '110108',
      category: '环境治理',
      body: 'A test description. '.repeat(30),
      tags: ['test'],
      uploader_id: 'admin',
      status: 'approved',
    }
    assert.equal((await request('cases/create', { payload: casePayload }, owner)).status, 403)
    assert.equal((await request('community/light', {}, owner)).status, 403)
    const identity = {
      name: 'Research participant',
      phone: '13800000009',
      organization: 'Test university',
      email: 'research@example.com',
      role: '成员',
      region: '北京市海淀区',
      dataLevel: '公开',
    }
    assert.equal(
      (await request('profile', { ...identity, role: 'admin', qualification: 'approved' }, owner))
        .status,
      200,
    )
    assert.equal((await request('me', undefined, owner)).body.user.role, 'user')
    assert.equal((await request('me', undefined, owner)).body.user.qualification, 'unverified')
    assert.equal((await request('profile', { ...identity, ownerId: 'owner' }, other)).status, 409)
    assert.deepEqual((await request('profile', undefined, other)).body.profile, {})
    const communities = (await request('qualification/communities', undefined, owner)).body
      .communities
    assert.ok(communities.length >= 2)
    const sample = JSON.parse(
      readFileSync(new URL('../src/mock/community.mock.json', import.meta.url), 'utf8'),
    )
    const selected = communities.find(
      (item) => !sample.communities.find((place) => place.id === item.id).litAt,
    )
    assert.ok(selected)
    const submission = { ...identity, communityId: selected.id }
    assert.equal((await request('qualification/submit', submission, owner)).status, 200)
    assert.equal((await request('qualification/submit', submission, owner)).status, 409)
    assert.equal((await request('cases/create', { payload: casePayload }, owner)).status, 403)
    let pending = (await request('admin/qualifications', undefined, admin)).body.requests.find(
      (item) => item.status === 'pending',
    )
    assert.equal(
      (await request('admin/qualification/review', { id: pending.id, status: 'approved' }, other))
        .status,
      403,
    )
    assert.equal(
      (
        await request(
          'admin/qualification/review',
          { id: pending.id, status: 'rejected', reason: 'Please supply correct identity' },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await request('me', undefined, owner)).body.user.qualification, 'rejected')
    assert.equal((await request('community/light', {}, owner)).status, 403)
    assert.equal((await request('qualification/submit', submission, owner)).status, 200)
    pending = (await request('admin/qualifications', undefined, admin)).body.requests.find(
      (item) => item.status === 'pending',
    )
    assert.equal(
      (
        await request(
          'admin/qualification/review',
          { id: pending.id, status: 'approved', communityId: 'forged-community' },
          admin,
        )
      ).status,
      400,
    )
    assert.equal(
      (
        await request(
          'admin/qualification/review',
          { id: pending.id, status: 'approved', communityId: selected.id },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await request('me', undefined, owner)).body.user.qualification, 'approved')
    assert.equal(
      (
        await request(
          'community/light',
          { communityId: communities.find((item) => item.id !== selected.id).id },
          owner,
        )
      ).status,
      403,
    )
    assert.equal((await request('community/light', {}, owner)).body.created, true)
    assert.equal((await request('community/light', {}, owner)).body.created, false)
    assert.equal((await request('community/me', undefined, owner)).body.lit, true)
    const uploaded = await request('cases/create', { payload: casePayload }, owner)
    assert.equal(uploaded.status, 200)
    assert.equal(uploaded.body.data.uploader_id, 'owner')
    assert.equal(uploaded.body.data.status, 'pending')
    assert.deepEqual((await request('cases/mine', undefined, other)).body.cases, [])
    assert.equal(
      (await request('cases/update', { id: uploaded.body.data.id, payload: casePayload }, other))
        .status,
      403,
    )
    const firstConversation = {
      id: 'historical-conversation',
      title: 'Preserved even after UI deletion',
      mode: 'analysis',
      createdAt: '2026-09-12T01:02:03.000Z',
      updatedAt: '2026-09-12T01:02:05.000Z',
      messages: [
        {
          id: 'question',
          role: 'user',
          content: 'A full research question',
          createdAt: '2026-09-12T01:02:03.000Z',
          status: 'sent',
        },
        {
          id: 'answer',
          role: 'assistant',
          content: 'A full customized answer',
          createdAt: '2026-09-12T01:02:04.000Z',
          status: 'done',
        },
      ],
    }
    const currentConversation = {
      ...firstConversation,
      id: 'current-conversation',
      title: 'Current conversation',
      messages: [
        {
          ...firstConversation.messages[0],
          id: 'current-question',
          content: 'Another full question',
        },
      ],
    }
    const snapshot = {
      ownerId: 'owner',
      activeConversationId: currentConversation.id,
      conversations: [currentConversation],
    }
    assert.equal(
      (await request('chat/snapshot', { conversations: [firstConversation] }, owner)).status,
      200,
    )
    assert.equal((await request('chat/snapshot', snapshot, owner)).status, 200)
    assert.equal((await request('chat/snapshot', snapshot, other)).status, 409)
    assert.equal((await request('chat/snapshot', undefined, other)).body.snapshot, null)
    const rapidMetadata = {
      id: 'rapid-deleted',
      title: 'Deleted before UI snapshot',
      createdAt: firstConversation.createdAt,
      updatedAt: firstConversation.updatedAt,
    }
    const rapidQuestion = { ...firstConversation.messages[0], id: 'rapid-question' }
    const rapidAnswer = {
      ...firstConversation.messages[1],
      id: 'rapid-answer',
      updatedAt: '2026-09-12T01:02:06.000Z',
      content: 'Complete reply preserved without a UI snapshot',
    }
    const rapidRecords = [
      { conversation: rapidMetadata, message: rapidQuestion },
      { conversation: rapidMetadata, message: rapidAnswer },
    ]
    assert.equal((await request('chat/archive', { records: rapidRecords })).status, 401)
    assert.equal(
      (await request('chat/archive', { ownerId: 'owner', records: rapidRecords }, other)).status,
      409,
    )
    assert.equal(
      (
        await request(
          'chat/archive',
          {
            records: [{ conversation: rapidMetadata, message: { ...rapidAnswer, role: 'admin' } }],
          },
          owner,
        )
      ).status,
      400,
    )
    assert.equal((await request('chat/archive', { records: rapidRecords }, owner)).status, 200)
    assert.equal(
      (
        await request(
          'chat/archive',
          {
            records: [
              {
                conversation: rapidMetadata,
                message: { ...rapidAnswer, updatedAt: undefined, content: '' },
              },
            ],
          },
          owner,
        )
      ).status,
      200,
    )
    assert.deepEqual((await request('chat/snapshot', undefined, owner)).body.snapshot, snapshot) // Independent of UI list/deletion.
    const before = (await request('admin/archive/account?userId=owner', undefined, admin)).body
    assert.equal(before.conversations.length, 3)
    assert.equal(
      before.conversations
        .find((item) => item.id === 'rapid-deleted')
        .messages.find((item) => item.id === 'rapid-answer').content,
      rapidAnswer.content,
    )
    assert.equal(
      before.conversations.find((item) => item.id === firstConversation.id).messages.length,
      2,
    )
    assert.equal(before.cases.length, 1)
    assert.equal(
      (
        await request(
          'admin/reset-password',
          { userId: 'owner', newPassword: 'Reset-test-secret' },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await request('me', undefined, owner)).body.user, null)
    assert.equal(
      (await request('login', { username: 'Research user', password: 'Original-test-secret' }))
        .status,
      401,
    )
    const resetLogin = await request('login', {
      username: 'Research user',
      password: 'Reset-test-secret',
    })
    const reset = resetLogin.cookie
    assert.equal(resetLogin.body.user.id, 'owner')
    const after = (await request('admin/archive/account?userId=owner', undefined, admin)).body
    assert.deepEqual(after, before) // Only authentication fields/sessions changed.
    assert.deepEqual((await request('chat/snapshot', undefined, reset)).body.snapshot, snapshot)
    assert.deepEqual((await request('cases/mine', undefined, reset)).body.cases, [
      uploaded.body.data,
    ])
    assert.equal((await request('community/me', undefined, reset)).body.lit, true)
    const exported = await request('admin/archive/export', {}, admin)
    assert.equal(exported.status, 200)
    assert.equal(exported.body.accounts, 3)
    assert.equal(exported.body.messages, 5)
    assert.equal(exported.body.cloudUploadEnabled, false)
    assert.equal((await request('admin/archive/cloud/upload', {}, admin)).status, 409)
    assert.equal((await request('admin/archive/cloud/prepare', {}, admin)).status, 200)
    const local = join(researchRoot, 'local-archive'),
      cloud = join(researchRoot, 'cloud-staging')
    assert.deepEqual(readJson(join(local, 'manifest.json')), readJson(join(cloud, 'manifest.json')))
    assert.equal(readJson(join(cloud, 'cloud-adapter.json')).enabled, false)
    let ownerFolder
    for (const folder of readdirSync(join(local, 'accounts'))) {
      const account = readJson(join(local, 'accounts', folder, 'account.json'))
      for (const name of ['account.json', 'conversations.json']) {
        const content = readFileSync(join(local, 'accounts', folder, name), 'utf8')
        assert.equal(content, readFileSync(join(cloud, 'accounts', folder, name), 'utf8'))
        for (const secret of [
          'password_hash',
          '"salt"',
          'token_hash',
          'Admin-test-secret',
          'Reset-test-secret',
          admin,
          reset,
        ])
          assert.ok(!content.includes(secret))
      }
      if (account.account.id === 'owner') ownerFolder = folder
    }
    assert.ok(ownerFolder)
    const conversations = readJson(
      join(local, 'accounts', ownerFolder, 'conversations.json'),
    ).conversations
    const historical = conversations.find((item) => item.id === firstConversation.id)
    assert.equal(historical.messages[0].role, 'user')
    assert.equal(historical.messages[1].role, 'assistant')
    assert.ok(
      historical.messages.every((item) => item.createdAt && item.receivedAt && item.content),
    )
    const timeline = readFileSync(join(local, 'events.jsonl'), 'utf8')
    assert.equal(timeline, readFileSync(join(cloud, 'events.jsonl'), 'utf8'))
    const events = timeline.trim().split('\n').map(JSON.parse)
    assert.ok(events.every((item) => item.accountId && item.recordedAt))
    assert.ok(events.some((item) => item.type === 'password_reset' && item.accountId === 'owner'))
    assert.ok(
      events.some(
        (item) =>
          item.type === 'chat_message_updated' &&
          item.data.message.content === 'A full customized answer',
      ),
    )
    for (const secret of [
      'Admin-test-secret',
      'Original-test-secret',
      'Reset-test-secret',
      admin,
      reset,
    ])
      assert.ok(!timeline.includes(secret))
    await request('admin/archive/export', {}, admin)
    assert.equal(readFileSync(join(local, 'events.jsonl'), 'utf8'), timeline) // Retrying exports never duplicates events.
    service.close()
    service = createAccountService(path, { researchRoot })
    assert.deepEqual(
      (await request('admin/archive/account?userId=owner', undefined, admin)).body,
      before,
    )
    assert.deepEqual((await request('chat/snapshot', undefined, reset)).body.snapshot, snapshot)
    assert.equal((await request('community/me', undefined, reset)).body.lit, true)
    await request('admin/archive/export', {}, admin)
    assert.equal(readFileSync(join(local, 'events.jsonl'), 'utf8'), timeline)
    const edited = await request(
      'profile',
      { ...identity, organization: 'Changed university' },
      reset,
    )
    assert.equal(edited.body.user.qualification, 'unverified')
    assert.equal(edited.body.user.communityId, null)
    assert.equal((await request('cases/create', { payload: casePayload }, reset)).status, 403)
    assert.equal((await request('community/light', {}, reset)).status, 403)
    assert.deepEqual((await request('cases/mine', undefined, reset)).body.cases, [
      uploaded.body.data,
    ])
    assert.equal(
      (
        await request(
          'qualification/submit',
          { ...submission, organization: 'Changed university' },
          reset,
        )
      ).status,
      200,
    )
    const stale = (await request('admin/qualifications', undefined, admin)).body.requests.find(
      (item) => item.status === 'pending',
    )
    await request('profile', { ...identity, organization: 'Another university' }, reset)
    assert.equal(
      (await request('admin/qualification/review', { id: stale.id, status: 'approved' }, admin))
        .status,
      409,
    )
    assert.equal((await request('me', undefined, reset)).body.user.qualification, 'pending')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    service.close()
    const target = relative(tmpdir(), directory)
    assert.ok(
      target.startsWith('yxt-research-test-') && !target.includes('..') && !isAbsolute(target),
    )
    rmSync(directory, { recursive: true, force: true }) // Verified exact mkdtemp fixture, never user records.
  }
})
