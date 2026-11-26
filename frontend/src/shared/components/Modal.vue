<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount, useId } from 'vue'
const titleId = useId()
const props = defineProps<{ open: boolean; title: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
let previous: HTMLElement | null = null
watch(
  () => props.open,
  async (open) => {
    await nextTick()
    if (open) {
      previous = document.activeElement as HTMLElement
      dialog.value?.showModal()
    } else if (dialog.value?.open) {
      dialog.value.close()
      previous?.focus()
    }
  },
)
onBeforeUnmount(() => {
  dialog.value?.close()
  previous?.focus()
})
</script>
<template>
  <dialog
    ref="dialog"
    class="modal"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @click="
      (e) => {
        if (e.target === dialog) emit('close')
      }
    "
  >
    <section>
      <div class="modal-head">
        <h2 :id="titleId">{{ title }}</h2>
        <button class="icon-button" aria-label="关闭弹窗" @click="emit('close')">×</button>
      </div>
      <slot />
    </section>
  </dialog>
</template>

<style scoped>
.modal {
  border: 1px solid #eee5ea;
  border-radius: 20px;
  width: min(490px, calc(100% - 32px));
  padding: 28px;
  max-height: calc(100dvh - 48px);
  color: #372d34;
  box-shadow: 0 25px 100px #33132624;
}
.modal::backdrop {
  background: #24101b66;
  backdrop-filter: blur(3px);
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 22px;
}
.modal-head h2 {
  margin: 0;
  font:
    600 22px/1.4 'Songti SC',
    'SimSun',
    serif;
}
.icon-button {
  width: 40px;
  min-height: 40px;
  border: 0;
  background: transparent;
  font-size: 24px;
  cursor: pointer;
  flex-shrink: 0;
}
.icon-button:focus-visible {
  outline: 3px solid #bf5863;
  outline-offset: 3px;
}
</style>
