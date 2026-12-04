const debugPort = process.env.YXT_CDP_PORT || '9223'
const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) =>
  response.json(),
)
const page = targets.find((target) => target.type === 'page')
if (!page?.webSocketDebuggerUrl) throw new Error('没有找到可调试的本地页面')

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let nextId = 0
const pending = new Map()
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (!message.id || !pending.has(message.id)) return
  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) reject(new Error(message.error.message))
  else resolve(message.result)
})

function command(method, params = {}) {
  const id = ++nextId
  socket.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

const pause = (duration = 750) => new Promise((resolve) => setTimeout(resolve, duration))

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
  await command('Page.navigate', { url: `http://127.0.0.1:5173${path}` })
  await pause(1100)
  const state = await evaluate(`({
    path: location.pathname + location.search,
    main: document.querySelector('#main-content')?.innerText.trim().slice(0, 120),
    error: document.querySelector('.route-recovery')?.innerText || ''
  })`)
  if (!state.main || state.error) throw new Error(`页面未正常显示：${JSON.stringify(state)}`)
  return state
}

async function clickRoute(href) {
  const clicked = await evaluate(`(() => {
    const link = [...document.querySelectorAll('a')].find((node) => node.getAttribute('href') === ${JSON.stringify(href)})
    link?.click()
    return Boolean(link)
  })()`)
  if (!clicked) throw new Error(`没有找到站内入口：${href}`)
  await pause(700)
  const state = await evaluate(`({
    path: location.pathname + location.search,
    main: document.querySelector('#main-content')?.innerText.trim().slice(0, 120),
    error: document.querySelector('.route-recovery')?.innerText || ''
  })`)
  if (!state.main || state.error)
    throw new Error(`站内切换后页面未正常显示：${JSON.stringify(state)}`)
  return state
}

await command('Runtime.enable')
await command('Page.enable')

const results = []
for (const path of [
  '/',
  '/products',
  '/chat?mode=深度分析',
  '/',
  '/community',
  '/cases',
  '/',
  '/contact',
  '/login',
  '/login/account',
  '/login/recover-username',
  '/login/recover-password',
  '/login/recover-password/verify',
  '/login/recover-password/reset',
  '/access-required',
  '/qualification/apply',
  '/qualification/status?state=pending',
  '/qualification/status?state=rejected',
  '/qualification/rejected',
  '/qualification/edit',
  '/notifications',
]) {
  results.push(await navigate(path))
}

await navigate('/')
const spaRoutes = []
for (const href of ['/products', '/', '/community', '/', '/cases', '/', '/contact', '/']) {
  spaRoutes.push(await clickRoute(href))
}

await navigate('/')
await evaluate(`document.querySelector('.gallery-tile')?.click()`)
await pause(250)
const galleryOpened = await evaluate(`Boolean(document.querySelector('.gallery-viewer'))`)
if (!galleryOpened) throw new Error('首页图片查看器未打开')
const galleryText = await evaluate(
  `document.querySelector('.gallery-viewer__caption')?.innerText.trim() || ''`,
)
if (!galleryText.includes('时间：')) throw new Error('图片简介或时间未显示')
await evaluate(`document.querySelector('.gallery-viewer__arrow--right')?.click()`)
await pause(200)
const nextGalleryText = await evaluate(
  `document.querySelector('.gallery-viewer__caption')?.innerText.trim() || ''`,
)
if (!nextGalleryText || nextGalleryText === galleryText) throw new Error('图片前后切换未生效')
await evaluate(`document.querySelector('.gallery-viewer__close')?.click()`)

await evaluate(`document.querySelector('.site-footer__team')?.click()`)
await pause(100)
const developersExpanded = await evaluate(
  `document.querySelector('.site-footer__developers')?.classList.contains('is-open')`,
)
if (!developersExpanded) throw new Error('页脚开发者名单未展开')

await navigate('/products')
const featureLinks = await evaluate(
  `[...document.querySelectorAll('.feature__button')].map((node) => node.href)`,
)
for (const mode of ['对话交流', '深度分析', '方案定制', '知识问答']) {
  if (!featureLinks.some((href) => new URL(href).searchParams.get('mode') === mode)) {
    throw new Error(`产品页缺少 ${mode} 对话入口`)
  }
}
const planLink = await evaluate(
  `[...document.querySelectorAll('.feature__button')].find((node) => node.closest('.feature')?.innerText.includes('方案定制'))?.href || ''`,
)
if (!planLink.includes('customize=1')) throw new Error('方案定制入口没有携带直达参数')
await command('Page.navigate', { url: planLink })
await pause(900)
const planState = await evaluate(`({
  active: document.querySelector('.mode-pill--active')?.innerText.trim(),
  drawer: Boolean(document.querySelector('.plan-drawer'))
})`)
if (planState.active !== '方案定制' || !planState.drawer) {
  throw new Error(`方案定制直达失败：${JSON.stringify(planState)}`)
}

await navigate('/contact')
await evaluate(`(() => {
  const values = ['测试用户', '本地测试单位', '13800000001', 'test@example.com']
  document.querySelectorAll('.contact-content input').forEach((node, index) => {
    node.value = values[index]
    node.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const textarea = document.querySelector('.contact-content textarea')
  textarea.value = '本地交互测试，不会发送到外部服务。'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  document.querySelector('.contact-content form').requestSubmit()
})()`)
await pause(200)
const contactSuccess = await evaluate(
  `document.querySelector('.contact-success')?.innerText.includes('留言已收到') || false`,
)
if (!contactSuccess) throw new Error('联系表单成功提示未显示')

await navigate('/login')
await evaluate(`(() => {
  const phone = document.querySelector('.auth-phone-input input')
  const code = document.querySelector('.auth-code-input input')
  phone.value = '13800000001'
  code.value = '123456'
  phone.dispatchEvent(new Event('input', { bubbles: true }))
  code.dispatchEvent(new Event('input', { bubbles: true }))
  document.querySelector('.auth-phone-card form').requestSubmit()
})()`)
await pause(500)
const loginDestination = await evaluate(`location.pathname`)
if (loginDestination !== '/qualification/apply') {
  throw new Error(`手机号登录未进入审核信息页：${loginDestination}`)
}

await evaluate(`(() => {
  const inputs = [...document.querySelectorAll('.qualification-card input')]
  inputs[3].value = '13800000002'
  inputs[3].dispatchEvent(new Event('input', { bubbles: true }))
  document.querySelector('.qualification-card form').requestSubmit()
})()`)
await pause(500)
const qualificationDestination = await evaluate(`location.pathname + location.search`)
if (qualificationDestination !== '/qualification/status?state=pending') {
  throw new Error(`提交审核信息后的跳转不正确：${qualificationDestination}`)
}

await navigate('/qualification/edit')
await evaluate(`(() => {
  const phone = document.querySelectorAll('.qualification-card input')[3]
  phone.value = '13811831333'
  phone.dispatchEvent(new Event('input', { bubbles: true }))
  document.querySelector('.qualification-card form').requestSubmit()
})()`)
await pause(150)
const occupiedPhoneError = await evaluate(
  `document.querySelector('.qualification-card small')?.innerText.trim() || ''`,
)
if (occupiedPhoneError !== '手机号被占用') throw new Error('资质重新提交的手机号错误态未显示')

await navigate('/notifications')
await evaluate(`localStorage.setItem('yxt_notifications', '[]'); location.reload()`)
await pause(900)
const emptyNotificationState = await evaluate(`({
  title: document.querySelector('.notifications-empty p')?.innerText.trim() || '',
  mascot: Boolean(document.querySelector('.notifications-empty img'))
})`)
if (emptyNotificationState.title !== '什么都没有~~~' || !emptyNotificationState.mascot) {
  throw new Error(`消息空状态不完整：${JSON.stringify(emptyNotificationState)}`)
}

console.log(
  JSON.stringify(
    {
      routes: results,
      spaRoutes,
      galleryText,
      nextGalleryText,
      developersExpanded,
      featureLinks,
      planState,
      contactSuccess,
      loginDestination,
      qualificationDestination,
      occupiedPhoneError,
      emptyNotificationState,
    },
    null,
    2,
  ),
)
socket.close()
