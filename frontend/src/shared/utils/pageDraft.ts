import { reactive, watch } from 'vue'
import { getLocalUser } from '../api/localAuth'

const memory = new Map<string, string>()
const MAX_AGE = 7 * 24 * 60 * 60 * 1000
export function discardPageDraft(name: string, owner: string) {
  const key = `yxt_page_draft:${owner}:${name}`
  memory.delete(key)
  try {
    if (typeof window !== 'undefined') window.sessionStorage.removeItem(key)
  } catch {
    /* Optional storage. */
  }
}

/** Browser-tab drafts only. Never use this for passwords, authentication or permissions. */
export function usePageDraft<T extends object>(name: string | (() => string), initial: () => T) {
  // Capture the owner: an old page/request must never write another account's draft.
  const owner = getLocalUser()?.id || 'visitor'
  const keyFor = () => `yxt_page_draft:${owner}:${typeof name === 'function' ? name() : name}`
  let key = keyFor()
  let replacing = false
  let restored = false
  function read(): T {
    restored = false
    const fallback = initial()
    try {
      let raw = memory.get(key)
      try {
        if (typeof window !== 'undefined') raw = window.sessionStorage.getItem(key) || raw
      } catch {
        /* Fall back to memory when storage access itself is denied. */
      }
      if (!raw) return fallback
      const entry = JSON.parse(raw)
      if (
        !entry.time ||
        Date.now() - entry.time > MAX_AGE ||
        !entry.value ||
        typeof entry.value !== 'object'
      )
        return fallback
      restored = true
      for (const [field, value] of Object.entries(fallback)) {
        if (
          field in entry.value &&
          (value === null || typeof entry.value[field] === typeof value)
        ) {
          Object.assign(fallback, { [field]: entry.value[field] })
        }
      }
    } catch {
      /* Disabled/corrupt storage must not break navigation. */
    }
    return fallback
  }
  const form = reactive(read()) as T
  function write() {
    if (replacing) return
    const raw = JSON.stringify({ time: Date.now(), value: form })
    restored = true
    memory.set(key, raw)
    try {
      if (typeof window !== 'undefined') window.sessionStorage.setItem(key, raw)
    } catch {
      /* In-memory draft remains usable. */
    }
  }
  function replace(value: T, discard = false) {
    replacing = true
    Object.assign(form, value)
    replacing = false
    if (discard) {
      restored = false
      memory.delete(key)
      try {
        if (typeof window !== 'undefined') window.sessionStorage.removeItem(key)
      } catch {
        /* No persistent storage. */
      }
    } else write()
  }
  function hasDraft() {
    return restored
  }
  watch(form, write, { deep: true, flush: 'sync' })
  if (typeof name === 'function')
    watch(
      keyFor,
      (next) => {
        key = next
        const value = read()
        replace(value, !restored)
      },
      { flush: 'sync' },
    )
  return { form, replace, clear: () => replace(initial(), true), hasDraft }
}
