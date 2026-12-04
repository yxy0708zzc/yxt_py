// Bulk reads avoid an account-by-account N+1 query when exporting all users.
export function readArchiveAccounts(db) {
  const accounts = new Map(
    db
      .prepare('SELECT id,username,role,kind,qualification,community_id,is_superadmin,is_enabled,permissions FROM users ORDER BY id')
      .all()
      .map((user) => [
        user.id,
        {
          account: {
            id: user.id,
            username: user.username,
            role: user.role,
            kind: user.kind,
            qualification: user.qualification,
            communityId: user.community_id,
            isSuperAdmin: Boolean(user.is_superadmin),
            isEnabled: Boolean(user.is_enabled),
            permissions: JSON.parse(user.permissions || '[]'),
          },
          profile: {},
          qualification: [],
          conversations: [],
          cases: [],
          community: user.community_id ? { id: user.community_id, lighting: null } : null,
        },
      ]),
  )
  const conversations = new Map()
  for (const row of db.prepare('SELECT * FROM user_profiles').all())
    accounts.get(row.user_id).profile = JSON.parse(row.payload)
  for (const { payload, ...row } of db
    .prepare('SELECT * FROM qualification_requests ORDER BY created_at')
    .all())
    accounts.get(row.user_id).qualification.push({ ...row, information: JSON.parse(payload) })
  for (const row of db.prepare('SELECT * FROM chat_conversations').all()) {
    const conversation = { ...JSON.parse(row.payload), messages: [] }
    conversations.set(`${row.user_id}:${row.id}`, conversation)
    accounts.get(row.user_id).conversations.push(conversation)
  }
  for (const row of db.prepare('SELECT * FROM chat_messages ORDER BY updated_at,id').all()) {
    const key = `${row.user_id}:${row.conversation_id}`
    if (!conversations.has(key)) {
      const conversation = { id: row.conversation_id, messages: [] }
      conversations.set(key, conversation)
      accounts.get(row.user_id).conversations.push(conversation)
    }
    conversations.get(key).messages.push({ ...JSON.parse(row.payload), receivedAt: row.updated_at })
  }
  for (const conversation of conversations.values())
    conversation.messages.sort((a, b) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || '')),
    )
  for (const row of db.prepare('SELECT * FROM local_cases').all())
    accounts.get(row.user_id).cases.push(JSON.parse(row.payload))
  const lights = new Map(
    db
      .prepare('SELECT community_id,created_at FROM community_lights')
      .all()
      .map((row) => [row.community_id, row]),
  )
  for (const item of accounts.values())
    if (item.community) item.community.lighting = lights.get(item.community.id) || null
  return [...accounts.values()]
}
export function readArchiveEvents(db, since = 0) {
  return db
    .prepare('SELECT * FROM research_events WHERE sequence>? ORDER BY sequence')
    .all(since)
    .map((event) => ({
      sequence: event.sequence,
      accountId: event.user_id,
      type: event.event_type,
      recordedAt: event.created_at,
      data: JSON.parse(event.payload),
    }))
}
