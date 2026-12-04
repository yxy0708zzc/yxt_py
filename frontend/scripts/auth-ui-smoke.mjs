// Credentials are supplied through stdin, not stored in this test source.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
let input = ''
for await (const chunk of process.stdin) input += chunk
const accounts = JSON.parse(input)
const targets = await fetch('http://127.0.0.1:9234/json/list').then((r) => r.json())
const page = targets.find((target) => target.type === 'page')
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})
let next = 0
let failChat = false,
  failMain = false,
  navigations = 0
const pending = new Map(),
  exceptions = []
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (message.method === 'Page.frameNavigated') navigations++
  if (message.method === 'Runtime.exceptionThrown')
    exceptions.push(message.params.exceptionDetails.text)
  if (message.method === 'Fetch.requestPaused') {
    const requested = new URL(message.params.request.url)
    const local =
      ['localhost', '127.0.0.1', '[::1]'].includes(requested.hostname) &&
      !(failChat && requested.pathname === '/api/v1/chat/stream') &&
      !(failMain && /^\/assets\/index-[^/]+\.js$/.test(requested.pathname))
    void command(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
      requestId: message.params.requestId,
      ...(local ? {} : { errorReason: 'InternetDisconnected' }),
    })
  }
  if (!message.id || !pending.has(message.id)) return
  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) reject(new Error(message.error.message))
  else resolve(message.result)
})
function command(method, params = {}) {
  const id = ++next
  socket.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}
const pause = (duration = 500) => new Promise((resolve) => setTimeout(resolve, duration))
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result.value
}
async function navigate(path) {
  await command('Page.navigate', { url: `http://localhost:5173${path}` })
  await pause(900)
}
async function setInput(selector, value) {
  await evaluate(
    `(() => { const input=document.querySelector(${JSON.stringify(selector)}); input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('input',{bubbles:true})); })()`,
  )
}
async function login(account) {
  await navigate('/login')
  await setInput('input[autocomplete="username"]', account.username)
  await setInput('input[autocomplete="current-password"]', account.password)
  await evaluate(`document.querySelector('.local-login-card form').requestSubmit()`)
  await pause(650)
  assert.equal(await evaluate('location.pathname'), '/profile')
  assert.equal(
    await evaluate(`document.querySelector('.profile-summary__name h2')?.innerText`),
    account.username,
  )
}
await command('Runtime.enable')
await command('Page.enable')
await command('Fetch.enable', { patterns: [{ urlPattern: '*' }] }) // Every non-loopback request is refused.
await navigate('/')
await evaluate(`document.querySelector('a[href="/products"]').click()`)
await pause()
assert.equal(await evaluate('location.pathname'), '/login')
await navigate('/community')
assert.equal(await evaluate('location.pathname'), '/login')
await setInput('input[autocomplete="username"]', 'incorrect user')
await setInput('input[autocomplete="current-password"]', 'incorrect password')
await evaluate(`document.querySelector('.local-login-card form').requestSubmit()`)
await pause()
assert.ok(
  await evaluate(
    `document.querySelector('[role="alertdialog"]')?.innerText.includes('登录出错，请确认用户名/密码正确')`,
  ),
)
assert.ok(await evaluate(`document.querySelector('[role="alertdialog"] img')?.naturalWidth > 0`))
const screenshot = await command('Page.captureScreenshot', { format: 'png' })
mkdirSync('C:/Users/HUAWEI/Documents/Codex/2026-09-10/dia/outputs', { recursive: true })
writeFileSync(
  'C:/Users/HUAWEI/Documents/Codex/2026-09-10/dia/outputs/local-login-error.png',
  Buffer.from(screenshot.data, 'base64'),
)
await evaluate(`document.querySelector('.local-dialog-close').click()`)
await login(accounts[0])
await navigate('/notifications')
assert.ok(
  await evaluate(
    `document.querySelector('.local-account-section')?.innerText.includes('账户管理（${accounts.length}）')`,
  ),
)
assert.ok(
  await evaluate(`document.querySelector('#main-content').innerText.includes('管理员 · 资质核验')`),
)
assert.ok(
  await evaluate(
    `document.querySelector('#main-content').innerText.includes('管理员专用 · 交互档案')`,
  ),
)
assert.equal(
  await evaluate(
    `fetch('/api/local-auth/admin/archive/status').then(r=>r.json()).then(r=>r.cloudUploadEnabled)`,
  ),
  false,
)
await evaluate(
  `([...document.querySelectorAll('button')].find(el=>el.innerText.includes('刷新本机档案'))).click()`,
)
await pause(700)
assert.equal(
  await evaluate(
    `fetch('/api/local-auth/admin/archive/status').then(r=>r.json()).then(r=>r.lastError)`,
  ),
  null,
)
assert.ok(
  await evaluate(`document.querySelector('#main-content').innerText.includes('未进行云端上传')`),
)
const screenshotAdmin = await command('Page.captureScreenshot', { format: 'png' })
writeFileSync(
  'C:/Users/HUAWEI/Documents/Codex/2026-09-10/dia/outputs/local-admin-accounts.png',
  Buffer.from(screenshotAdmin.data, 'base64'),
)
for (const account of accounts.slice(1)) {
  await login(account)
  await navigate('/notifications')
  if (account.role === 'admin') {
    assert.equal(await evaluate(`document.querySelector('.local-account-section') !== null`), true)
    assert.equal(await evaluate(`fetch('/api/v1/admin/metrics').then(r=>r.status)`), 200)
    continue
  }
  assert.equal(await evaluate(`document.querySelector('.local-account-section') !== null`), false)
  assert.equal(
    await evaluate(`fetch('/api/local-auth/admin/archive/status').then(r=>r.status)`),
    403,
  )
  await navigate('/cases/upload')
  assert.ok(
    await evaluate(`document.querySelector('#main-content').innerText.includes('资质核验')`),
  )
  assert.equal(
    await evaluate(
      `fetch('/api/local-auth/community/light',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)`,
    ),
    403,
  )
  await navigate('/qualification/apply')
  assert.ok(await evaluate(`document.querySelector('select')?.options.length > 1`))
}
await login(accounts[0])
for (let round = 0; round < 3; round++) {
  for (const path of ['/', '/products', '/chat', '/community', '/cases', '/', '/contact']) {
    const clicked = await evaluate(
      `(() => { const a=[...document.querySelectorAll('a')].find((el)=>el.getAttribute('href')===${JSON.stringify(path)}); if(!a)return false;a.click();return true; })()`,
    )
    if (!clicked) await navigate(path)
    else await pause(650)
    assert.equal(await evaluate('location.pathname'), path)
    assert.ok(
      await evaluate(`document.querySelector('#main-content')?.innerText.trim().length > 0`),
    )
    assert.equal(await evaluate(`document.querySelector('.route-recovery') !== null`), false)
  }
}
await navigate('/chat')
await setInput('textarea', '离线演示：老旧小区停车如何治理？')
await evaluate(
  `document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`,
)
await pause(650)
assert.ok(
  await evaluate(`document.querySelector('#main-content').innerText.includes('本地演示回复')`),
)
assert.ok(
  await evaluate(
    `fetch('/api/local-auth/admin/archive/account?userId=local-admin-wqj').then(r=>r.json()).then(r=>r.conversations.some(c=>c.messages.some(m=>m.content.includes('本地演示回复'))))`,
  ),
)
await pause(1300)
assert.ok(
  await evaluate(
    `fetch('/api/local-auth/chat/snapshot').then(r=>r.json()).then(r=>r.snapshot?.conversations.some(c=>c.messages.some(m=>m.content.includes('本地演示回复'))))`,
  ),
)
await evaluate(
  `Object.keys(localStorage).filter(key=>key.startsWith('yixintong_chat_state_v1:')).forEach(key=>localStorage.removeItem(key))`,
)
await navigate('/chat')
assert.ok(
  await evaluate(`document.querySelector('#main-content').innerText.includes('本地演示回复')`),
)
assert.equal(exceptions.length, 0)
await evaluate(`window.dispatchEvent(new Event('yxt:page-busy'))`)
assert.equal(
  await evaluate(`getComputedStyle(document.querySelector('#yxt-fatal-fallback')).display`),
  'flex',
)
assert.ok(await evaluate(`document.querySelector('#yxt-fatal-fallback img').naturalWidth>0`))
const beforeRefresh = navigations
await evaluate(`document.querySelector('#yxt-fatal-refresh').click()`)
await pause(1000)
assert.ok(navigations > beforeRefresh)
assert.equal(
  await evaluate(`getComputedStyle(document.querySelector('#yxt-fatal-fallback')).display`),
  'none',
)
failChat = true
await setInput('textarea', '网络故障测试（仅在本机测试请求）')
await evaluate(
  `document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`,
)
await pause(650)
assert.ok(
  await evaluate(
    `document.querySelector('.chat-messages .busy-status')?.innerText.includes('页面繁忙，请刷新后重试')`,
  ),
)
assert.ok(
  await evaluate(`document.querySelector('.chat-messages .busy-status img')?.naturalWidth>0`),
)
failChat = false
const beforeChatRefresh = navigations
await evaluate(`document.querySelector('.chat-messages .busy-status button').click()`)
await pause(1000)
assert.ok(navigations > beforeChatRefresh)
// Clear stale failed UI message by starting a new conversation, rather than inventing a success.
await evaluate(
  `([...document.querySelectorAll('button')].find(el=>el.innerText.includes('开启新的对话')))?.click()`,
)
await pause(250)
await navigate('/notifications')
assert.ok(
  await evaluate(`document.querySelector('.backend-status')?.innerText.includes('本地演示回复')`),
)
assert.equal(exceptions.length, 0)
failMain = true
await command('Page.reload', { ignoreCache: true })
await pause(1100)
assert.equal(
  await evaluate(`getComputedStyle(document.querySelector('#yxt-fatal-fallback')).display`),
  'flex',
)
assert.ok(
  await evaluate(
    `document.querySelector('#yxt-fatal-fallback').innerText.includes('页面繁忙，请刷新后重试')`,
  ),
)
failMain = false
await evaluate(`document.querySelector('#yxt-fatal-refresh').click()`)
await pause(1000)
assert.ok(await evaluate(`document.querySelector('#main-content')?.innerText.trim().length>0`))
await evaluate(
  `fetch('/api/local-auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})`,
)
await navigate('/login')
console.log(
  'UI verified: six password logins, two admins, 21 SPA switches, loopback-only SSE chat, owned history recovery, busy overlays, chat network failure, blocked JS bootstrap, and real browser refresh recovery; no unexpected runtime exceptions.',
)
await command('Browser.close')
socket.close()
