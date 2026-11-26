// 案例库列表状态：数据/加载/错误三态 + 请求参数
// 设计原则：URL query 是唯一事实源（保证翻页/切换视图不丢条件、分享链接可复现），
// 本 store 只负责按参数取数与状态管理，参数拼装与同步在 CasesView 中完成。
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { casesApi } from '../api/cases'
import type { CaseCategoryCount, CaseListItem, CaseListQuery, PagedResult } from '../types/cases'

export const useCasesStore = defineStore('cases', () => {
  const list = ref<PagedResult<CaseListItem> | null>(null)
  const categories = ref<CaseCategoryCount[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** 发起中的请求序号：防止慢请求覆盖新结果 */
  let seq = 0

  async function fetchList(query: CaseListQuery): Promise<void> {
    const mySeq = ++seq
    loading.value = true
    error.value = null
    try {
      const result = await casesApi.listCases(query)
      if (mySeq === seq) list.value = result
    } catch (e) {
      if (mySeq === seq) {
        error.value = e instanceof Error ? e.message : '加载失败'
        list.value = null
      }
    } finally {
      if (mySeq === seq) loading.value = false
    }
  }

  async function fetchCategories(): Promise<void> {
    try {
      categories.value = await casesApi.listCategories()
    } catch {
      /* 分类计数失败不阻塞主流程，胶囊仍可用静态字典渲染 */
    }
  }

  function $resetList() {
    seq++
    list.value = null
    error.value = null
    loading.value = false
  }

  return { list, categories, loading, error, fetchList, fetchCategories, $resetList }
})
