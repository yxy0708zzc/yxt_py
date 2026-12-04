import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
export function createBackgroundArchive(dbPath, root) {
  const worker = new Worker(new URL('./archive-worker.mjs', import.meta.url), {
    workerData: { dbPath, root },
    execArgv: [],
  })
  worker.unref()
  let status = {
      root,
      localPath: join(root, 'local-archive'),
      cloudStagingPath: join(root, 'cloud-staging'),
      exportedAt: null,
      lastEventSequence: 0,
      cloudUploadEnabled: false,
      lastError: null,
    },
    next = 0,
    closed = false,
    dead = false
  const pending = new Map()
  const failed = () => {
    dead = true
    status.lastError = '归档进程暂时不可用，问答仍保存在本机数据库'
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer)
      reject(new Error(status.lastError))
    }
    pending.clear()
  }
  worker.on('error', failed)
  worker.on('exit', () => {
    if (!closed) failed()
  })
  worker.on('message', (message) => {
    if (message.status) status = message.status
    if (!message.id) return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.error) entry.reject(new Error(message.error))
    else {
      status = { ...status, ...message.result }
      entry.resolve(message.result)
    }
  })
  function request(action) {
    if (dead || closed) return Promise.reject(new Error('归档进程不可用'))
    return new Promise((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('归档处理超时，数据仍保存在数据库'))
      }, 60000)
      timer.unref()
      pending.set(id, { resolve, reject, timer })
      worker.postMessage({ id, action })
    })
  }
  return {
    schedule: () => {
      if (!closed && !dead) worker.postMessage({ action: 'schedule' })
    },
    status: () => status,
    flush: () => request('flush'),
    close: async () => {
      if (closed) return
      try {
        if (!dead) await request('close')
      } finally {
        closed = true
        await worker.terminate()
      }
    },
  }
}
