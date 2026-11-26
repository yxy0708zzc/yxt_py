<script setup lang="ts">
// 审核状态徽章：审核中（橙）/ 已通过（绿）/ 未通过（红）（设计稿"个人中心-个人案例管理"）
import type { CaseStatus } from '../../types/cases'

defineProps<{ status: CaseStatus }>()

const LABELS: Record<CaseStatus, string> = {
  pending: '审核中',
  approved: '已通过',
  rejected: '未通过',
}
</script>

<template>
  <span class="case-status" :class="`case-status--${status}`">{{ LABELS[status] }}</span>
</template>

<style scoped>
.case-status {
  display: inline-block;
  flex: none;
  padding: 5px 14px;
  border-radius: 999px;
  font-size: 13px;
  white-space: nowrap;
}

.case-status--pending {
  color: #b25f06;
  background: #fdf1e2;
}

.case-status--approved {
  color: #17803d;
  background: #e4f6ea;
}

.case-status--rejected {
  color: #c21f30;
  background: #fde8ea;
}
</style>
