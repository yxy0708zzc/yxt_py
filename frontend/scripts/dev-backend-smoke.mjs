// Isolated development proxy smoke test; never writes the PC's actual account database.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { createBackend } from '../../server/backend/app.mjs'
const directory = mkdtempSync(join(tmpdir(), 'yxt-dev-proxy-test-'))
const backend = createBackend({
  dbPath: join(directory, 'accounts.sqlite'),
  researchRoot: join(directory, 'research'),
})
let vite
try {
  backend.accounts.seed([
    { id: 'proxy-test', username: 'Proxy tester', password: 'Proxy-test-secret' },
  ])
  await new Promise((resolve, reject) => {
    backend.server.once('error', reject)
    backend.server.listen(8504, 'localhost', resolve)
  })
  const frontend = fileURLToPath(new URL('..', import.meta.url))
  vite = spawn(
    process.execPath,
    [join(frontend, 'node_modules/vite/bin/vite.js'), '--port', '5187', '--strictPort'],
    {
      cwd: frontend,
      windowsHide: true,
      env: {
        ...process.env,
        VITE_USE_BACKEND: 'true',
        VITE_LOCAL_OFFLINE: 'true',
        VITE_DEMO_DATA: 'true',
        VITE_CASES_API_BASE: '',
        VITE_COMMUNITY_API_BASE: '',
        VITE_CHAT_HISTORY_API_BASE: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let log = ''
  vite.stdout.on('data', (value) => (log += value))
  vite.stderr.on('data', (value) => (log += value))
  const base = 'http://localhost:5187'
  let ready = false
  for (let i = 0; i < 40; i++) {
    if (vite.exitCode !== null) throw new Error(log)
    try {
      const result = await fetch(base + '/api/v1/health')
      if (result.ok) {
        ready = true
        break
      }
    } catch {}
    await delay(150)
  }
  assert.ok(ready, log)
  const login = await fetch(base + '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ username: 'Proxy tester', password: 'Proxy-test-secret' }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const me = await fetch(base + '/api/local-auth/me', { headers: { Cookie: cookie } })
  assert.equal((await me.json()).user.id, 'proxy-test')
  const chat = await fetch(base + '/api/v1/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie },
    body: JSON.stringify({
      request_id: randomUUID(),
      conversation_id: randomUUID(),
      session_id: randomUUID(),
      user_message_id: randomUUID(),
      assistant_message_id: randomUUID(),
      mode: '对话交流',
      question: '开发代理验证',
    }),
  })
  assert.equal(chat.status, 200)
  const output = await chat.text()
  assert.match(output, /"type":"done"/)
  assert.match(output, /本地演示回复/)
  const html = await fetch(base).then((r) => r.text())
  assert.match(html, /src\/main.ts/)
  console.log(
    'Development verified: Vite hot frontend, versioned/legacy auth proxies, same-origin cookie login and SSE through backend; isolated DB, no external calls.',
  )
} finally {
  if (vite && vite.exitCode === null) {
    const exited = new Promise((resolve) => vite.once('exit', resolve))
    vite.kill()
    await exited
  }
  await backend.close({ graceMs: 1000 })
  const target = relative(tmpdir(), directory)
  assert.ok(target && !target.startsWith('..') && !isAbsolute(target))
  rmSync(directory, { recursive: true, force: true })
}
