import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalUser } from '../api/localAuth'
import { usePageDraft } from './pageDraft'

let serial = 0
const scopes: ReturnType<typeof effectScope>[] = []
function scoped<T>(fn: () => T) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(fn)!
}
describe('account-scoped return-page drafts', () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) || null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    })
    setLocalUser({ id: `draft-fixture-${++serial}`, username: '测试', role: 'user' })
  })
  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop())
    setLocalUser(null)
    vi.unstubAllGlobals()
  })
  it('leaving and returning, including restored tab storage, preserves unfinished fields', () => {
    const first = scoped(() => usePageDraft('form', () => ({ text: '', mode: '对话交流' })))
    first.form.text = '已经输入的内容'
    first.form.mode = '深度分析'
    const second = scoped(() => usePageDraft('form', () => ({ text: '', mode: '对话交流' })))
    expect(second.form).toEqual(first.form)
  })
  it('different accounts never see one another’s drafts', () => {
    scoped(() => usePageDraft('form', () => ({ text: '' }))).form.text = 'A的私人内容'
    setLocalUser({ id: 'different-user', username: 'B', role: 'user' })
    expect(scoped(() => usePageDraft('form', () => ({ text: '' }))).form.text).toBe('')
  })
  it('new/edit/conversation keys switch without losing either draft', () => {
    const key = ref('new')
    const draft = scoped(() =>
      usePageDraft(
        () => key.value,
        () => ({ text: '' }),
      ),
    )
    draft.form.text = '新建草稿'
    key.value = 'existing'
    expect(draft.form.text).toBe('')
    expect(draft.hasDraft()).toBe(false)
    draft.form.text = '编辑草稿'
    key.value = 'new'
    expect(draft.form.text).toBe('新建草稿')
    key.value = 'existing'
    expect(draft.form.text).toBe('编辑草稿')
  })
  it('explicit cancel/success discards a draft rather than resurrecting submitted data', () => {
    const draft = scoped(() => usePageDraft('form', () => ({ text: '' })))
    draft.form.text = '已提交'
    draft.clear()
    expect(draft.hasDraft()).toBe(false)
    expect(scoped(() => usePageDraft('form', () => ({ text: '' }))).form.text).toBe('')
  })
  it('disabled storage still supports page return in memory', () => {
    vi.stubGlobal('window', {
      get sessionStorage() {
        throw new Error('disabled')
      },
    })
    const draft = scoped(() => usePageDraft('form', () => ({ text: '' })))
    draft.form.text = '保留'
    expect(scoped(() => usePageDraft('form', () => ({ text: '' }))).form.text).toBe('保留')
  })
  it('an old component continues writing only its captured owner after account switch', () => {
    const first = scoped(() => usePageDraft('form', () => ({ text: '' })))
    setLocalUser({ id: 'later-account', username: 'B', role: 'user' })
    first.form.text = '迟到的旧内容'
    expect(scoped(() => usePageDraft('form', () => ({ text: '' }))).form.text).toBe('')
  })
})
