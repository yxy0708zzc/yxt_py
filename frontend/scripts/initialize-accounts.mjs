import { createAccountService } from '../local/account-service.mjs'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
let input = ''
for await (const chunk of process.stdin) input += chunk
const service = createAccountService(
  fileURLToPath(new URL('../.local-data/accounts.sqlite', import.meta.url)),
  { researchRoot: process.env.YXT_RESEARCH_ROOT || join(homedir(), 'Documents', 'Yixintong-Data') },
)
try {
  const accounts = service.seed(JSON.parse(input))
  console.log(`本地账户初始化完成：${accounts.length} 个账户。密码仅保存加盐哈希。`)
} finally {
  await service.close()
}
