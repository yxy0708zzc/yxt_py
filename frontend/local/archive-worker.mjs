import { parentPort, workerData } from 'node:worker_threads'
import { DatabaseSync } from 'node:sqlite'
import { createResearchArchive } from './research-archive.mjs'
import { readArchiveAccounts, readArchiveEvents } from './archive-data.mjs'
const db = new DatabaseSync(workerData.dbPath, { readOnly: true })
db.exec('PRAGMA busy_timeout=5000')
let snapshot
function readAccounts() {
  db.exec('BEGIN')
  try {
    snapshot = { accounts: readArchiveAccounts(db), events: readArchiveEvents(db) }
    db.exec('COMMIT')
    return snapshot.accounts
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
const archive = createResearchArchive(
  workerData.root,
  readAccounts,
  () => snapshot.events,
  (status) => parentPort.postMessage({ type: 'status', status }),
)
parentPort.postMessage({ type: 'status', status: archive.status() })
parentPort.on('message', ({ id, action }) => {
  try {
    if (action === 'schedule') {
      archive.schedule()
      return
    }
    const result = archive.flush()
    if (action === 'close') db.close()
    parentPort.postMessage({ id, result })
  } catch {
    parentPort.postMessage({
      id,
      error: '本地档案暂时不可写，源记录仍保存在数据库',
      status: archive.status(),
    })
  }
})
