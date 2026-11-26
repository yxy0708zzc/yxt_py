import { ref, shallowRef, onScopeDispose } from 'vue'
export function useResource<T>(loader: (signal: AbortSignal) => Promise<T>) {
  const data = shallowRef<T | null>(null),
    error = ref(''),
    loading = ref(false)
  let controller: AbortController | undefined
  async function refresh() {
    controller?.abort()
    const own = new AbortController()
    controller = own
    loading.value = true
    error.value = ''
    try {
      const result = await loader(own.signal)
      if (!own.signal.aborted) data.value = result
    } catch (e) {
      if (!own.signal.aborted) {
        data.value = null
        error.value = e instanceof Error ? e.message : '加载失败'
      }
    } finally {
      if (!own.signal.aborted) loading.value = false
    }
  }
  function clear() {
    controller?.abort()
    data.value = null
    error.value = ''
    loading.value = false
  }
  onScopeDispose(() => controller?.abort())
  return { data, error, loading, refresh, clear }
}
