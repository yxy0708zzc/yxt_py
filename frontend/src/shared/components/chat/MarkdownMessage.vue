<script setup lang="ts">
import { computed } from 'vue'
import { renderChatMarkdown } from '../../utils/chatMarkdown'

const props = defineProps<{ source: string }>()
const html = computed(() => renderChatMarkdown(props.source))
</script>

<template>
  <div class="chat-markdown" v-html="html" />
</template>
