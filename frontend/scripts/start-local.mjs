import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const cwd = fileURLToPath(new URL('..', import.meta.url))
const env = {
  ...process.env,
  VITE_LOCAL_OFFLINE: 'true',
  VITE_USE_BACKEND: 'true',
  VITE_CASES_API_BASE: '',
  VITE_COMMUNITY_API_BASE: '',
  VITE_CHAT_HISTORY_API_BASE: '',
  VITE_DEMO_DATA: 'true',
}
function run(script, args) {
  return spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    cwd,
    env,
    stdio: 'inherit',
    windowsHide: true,
  })
}
const build = run('../node_modules/vite/bin/vite.js', ['build'])
build.on('exit', (code) => {
  if (code !== 0) {
    process.exitCode = code || 1
    return
  }
  const preview = run('../../server/backend/dev.mjs', [])
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => preview.kill(signal))
  preview.on('exit', (status) => {
    process.exitCode = status || 0
  })
})
