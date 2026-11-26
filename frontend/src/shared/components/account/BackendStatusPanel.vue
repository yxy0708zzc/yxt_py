<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import BusyStatus from '../BusyStatus.vue'
import { appPath } from '../../utils/appPath'
const status = ref<{
  active: number
  queued: number
  peak: number
  concurrency: number
  completed: number
  generation_errors: number
  event_loop_p95_ms: number
  provider: string
}>()
const usage = ref<
  {
    id: string
    user_id: string
    status: string
    input_tokens: number
    output_tokens: number
    created_at: string
  }[]
>([])
const failed = ref(false)
const totals = ref<{ requests: number; input_tokens: number; output_tokens: number }>()
let timer: ReturnType<typeof setInterval>
async function load() {
  try {
    const responses = await Promise.all(
      ['/api/v1/admin/metrics', '/api/v1/admin/usage?limit=10'].map((url) =>
        fetch(appPath(url), { credentials: 'same-origin' }),
      ),
    )
    if (responses.some((response) => !response.ok)) throw new Error()
    const [metrics, history] = await Promise.all(responses.map((response) => response.json()))
    status.value = metrics.data
    usage.value = history.data.items
    totals.value = history.data.totals
    failed.value = false
  } catch {
    failed.value = true
  }
}
onMounted(() => {
  void load()
  timer = setInterval(() => void load(), 10000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>
<template>
  <section class="backend-status">
    <header>
      <h2>本地后端状态</h2>
      <button type="button" @click="load">更新状态</button>
    </header>
    <BusyStatus v-if="failed" compact />
    <template v-else-if="status">
      <p>
        当前：{{
          status.provider === 'demo'
            ? '本地演示回复，真实智能体待接入'
            : status.provider === 'agent'
              ? '已接入智能体（上游流式回复）'
              : status.provider
        }}
        · 同时生成 {{ status.active }}/{{ status.concurrency }} · 排队 {{ status.queued }} ·
        并发峰值 {{ status.peak }}
      </p>
      <p>
        已完成 {{ status.completed }} 次 · 异常 {{ status.generation_errors }} 次 · 主循环 P95
        {{ status.event_loop_p95_ms }} ms
      </p>
      <details>
        <p v-if="totals">
          累计 {{ totals.requests }} 次请求 · 估算输入 {{ totals.input_tokens }} / 输出
          {{ totals.output_tokens }} token ·
          {{ status.provider === 'demo' ? '本地演示不计费' : '取自上游计量，费用未接入' }}
        </p>
        <summary>最近10次请求用量（估算，不是真实模型账单）</summary>
        <div class="usage-table">
          <table>
            <thead>
              <tr>
                <th>账户ID</th>
                <th>时间</th>
                <th>状态</th>
                <th>输入/输出 token</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in usage" :key="item.id">
                <td>{{ item.user_id }}</td>
                <td>{{ new Date(item.created_at).toLocaleString() }}</td>
                <td>{{ item.status }}</td>
                <td>{{ item.input_tokens }}/{{ item.output_tokens }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="!usage.length">暂时没有生成记录</p>
        </div>
      </details>
    </template>
  </section>
</template>
<style scoped>
.backend-status {
  margin: 24px 0;
  padding: 22px;
  background: #f9f8fa;
  border-radius: 14px;
  font-size: 13px;
  color: #56515a;
}
.backend-status header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.backend-status h2 {
  font-size: 17px;
  color: #242126;
  margin: 0;
}
.backend-status button {
  background: white;
  color: #872118;
  border: 1px solid #ddd;
  border-radius: 20px;
  padding: 7px 14px;
  cursor: pointer;
}
.backend-status p {
  margin: 13px 0;
  line-height: 1.8;
}
.backend-status summary {
  cursor: pointer;
}
.usage-table {
  overflow: auto;
}
.usage-table table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  margin-top: 12px;
}
.usage-table td,
.usage-table th {
  padding: 9px;
  border-bottom: 1px solid #e5e1e6;
  white-space: nowrap;
}
</style>
