import { mkdirSync, readFileSync, writeFileSync, renameSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

// Local materialization only. No network client or cloud credentials are used here.
export function createResearchArchive(root, readAccounts, readEvents, onResult) {
  const local = join(root, 'local-archive'),
    cloud = join(root, 'cloud-staging')
  let cursor = 0,
    lastExportAt = null,
    lastError = null,
    timer
  try {
    mkdirSync(local, { recursive: true })
    mkdirSync(cloud, { recursive: true })
  } catch {
    lastError = '档案目录不可用，数据仍保存在本机数据库，恢复硬盘连接后可重试'
  }
  try {
    const manifest = JSON.parse(readFileSync(join(local, 'manifest.json'), 'utf8'))
    cursor = manifest.lastEventSequence || 0
    lastExportAt = manifest.exportedAt || null
  } catch {
    /* New archive. */
  }
  function writeText(base, name, value) {
    const target = join(base, name)
    mkdirSync(join(target, '..'), { recursive: true })
    const temporary = `${target}.${randomUUID()}.tmp`
    writeFileSync(temporary, value, { mode: 0o600 })
    renameSync(temporary, target)
  }
  function writeJson(base, name, value) {
    writeText(base, name, JSON.stringify(value, null, 2))
  }
  function flush() {
    clearTimeout(timer)
    timer = undefined
    try {
      const accounts = readAccounts()
      // SQLite is the authoritative timeline. Rebuild atomically so interrupted
      // writes, replaced disks, or a stale manifest cannot lose or duplicate events.
      const events = readEvents(0)
      for (const account of accounts) {
        // Hash account IDs for safe, stable folder names. Password reset never changes them.
        const folder = join(
          'accounts',
          createHash('sha256').update(account.account.id).digest('hex').slice(0, 24),
        )
        writeJson(local, join(folder, 'account.json'), {
          schemaVersion: 1,
          account: account.account,
          profile: account.profile,
          qualification: account.qualification,
          cases: account.cases,
          community: account.community,
        })
        writeJson(local, join(folder, 'conversations.json'), {
          schemaVersion: 1,
          conversations: account.conversations,
        })
        mkdirSync(join(cloud, folder), { recursive: true })
        for (const name of ['account.json', 'conversations.json'])
          copyFileSync(join(local, folder, name), join(cloud, folder, name))
      }
      writeText(
        local,
        'events.jsonl',
        events.map((event) => JSON.stringify(event)).join('\n') + (events.length ? '\n' : ''),
      )
      cursor = events.at(-1)?.sequence || 0
      // Include full timeline in the local cloud-ready copy, but never transmit it.
      copyFileSync(join(local, 'events.jsonl'), join(cloud, 'events.jsonl'))
      lastExportAt = new Date().toISOString()
      lastError = null
      const manifest = {
        schemaVersion: 1,
        exportedAt: lastExportAt,
        lastEventSequence: cursor,
        accounts: accounts.length,
        messages: accounts.reduce(
          (count, item) =>
            count + item.conversations.reduce((sum, c) => sum + c.messages.length, 0),
          0,
        ),
        cloudUploadEnabled: false,
        cloudState: 'local-copy-only',
        credentialsIncluded: false,
      }
      writeJson(local, 'manifest.json', manifest)
      writeJson(cloud, 'manifest.json', manifest)
      writeJson(cloud, 'cloud-adapter.json', {
        enabled: false,
        provider: null,
        endpoint: null,
        bucket: null,
        uploadState: 'awaiting-explicit-configuration',
      })
      const result = { ...manifest, root, localPath: local, cloudStagingPath: cloud, lastError }
      onResult?.(result)
      return result
    } catch (error) {
      lastError = '本地档案写入失败，请检查目录权限和硬盘空间'
      onResult?.({
        root,
        localPath: local,
        cloudStagingPath: cloud,
        exportedAt: lastExportAt,
        lastEventSequence: cursor,
        cloudUploadEnabled: false,
        lastError,
      })
      throw error
    }
  }
  function schedule() {
    if (!timer) {
      timer = setTimeout(() => {
        try {
          flush()
        } catch {
          /* Source records remain durable in SQLite; admin status reports the failure. */
        }
      }, 2000)
      timer.unref()
    }
  }
  return {
    flush,
    schedule,
    status: () => ({
      root,
      localPath: local,
      cloudStagingPath: cloud,
      exportedAt: lastExportAt,
      lastEventSequence: cursor,
      cloudUploadEnabled: false,
      lastError,
    }),
    close: () => {
      clearTimeout(timer)
      try {
        flush()
      } catch {
        /* Keep database records for the next retry. */
      }
    },
  }
}
