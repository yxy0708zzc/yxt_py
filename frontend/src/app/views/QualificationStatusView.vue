<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../../shared/stores/auth'

const router = useRouter()
const auth = useAuthStore()
const state = computed(() => auth.user?.qualification || 'unverified')

function continueFlow() {
  if (state.value === 'rejected') {
    void router.push('/qualification/edit')
    return
  }
  void router.push(
    state.value === 'unverified'
      ? '/qualification/apply'
      : state.value === 'approved'
        ? '/chat'
        : '/profile',
  )
}
</script>

<template>
  <main class="review-page">
    <div class="review-page__mock" aria-hidden="true">
      <span></span><span></span><span></span><span></span>
    </div>
    <section class="review-dialog" role="dialog" aria-modal="true">
      <h1>
        {{
          state === 'approved'
            ? '资质核验已通过'
            : state === 'pending'
              ? '资质申请正在审核'
              : '该功能需通过审核后使用'
        }}
      </h1>
      <p v-if="state === 'approved'">已完成认证，无需重复提交；可以上传个人案例并点亮本人社区。</p>
      <p v-else-if="state === 'pending'">
        申请已提交，无需重复填写。审核只影响案例上传和社区点亮，对话与浏览仍可使用。
      </p>
      <p v-else-if="state === 'rejected'" class="review-dialog__rejected">
        您的申请已被驳回，请根据审核意见修改信息。
      </p>
      <p v-else>请提交资质信息；管理员核验通过后可上传案例并点亮社区。</p>
      <button type="button" @click="continueFlow">
        {{
          state === 'pending'
            ? '返回个人中心'
            : state === 'approved'
              ? '开始对话'
              : state === 'rejected'
                ? '重新编辑'
                : '提交资质核验'
        }}
      </button>
    </section>
  </main>
</template>

<style scoped>
.review-page {
  position: relative;
  display: grid;
  min-height: 760px;
  place-items: center;
  overflow: hidden;
  background: #f8f7f8;
}
.review-page__mock {
  position: absolute;
  inset: 0;
  padding: 90px 14vw;
  filter: blur(8px);
  opacity: 0.55;
}
.review-page__mock span {
  display: block;
  height: 54px;
  margin: 26px 0;
  border-radius: 12px;
  background: #d8d5d7;
}
.review-page__mock span:nth-child(2) {
  width: 65%;
  margin-left: auto;
}
.review-page__mock span:nth-child(3) {
  width: 78%;
}
.review-page__mock span:nth-child(4) {
  width: 54%;
  margin-left: auto;
}
.review-dialog {
  position: relative;
  width: min(620px, calc(100% - 36px));
  padding: 64px 62px 54px;
  border-radius: 28px;
  background: #fff;
  box-shadow: 0 26px 78px rgba(31, 25, 28, 0.18);
  text-align: center;
}
.review-dialog h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 34px;
}
.review-dialog p {
  margin: 18px 0 32px;
  color: #787176;
  line-height: 1.8;
}
.review-dialog__rejected {
  color: #b51d28 !important;
}
.review-dialog button {
  min-width: 150px;
  min-height: 50px;
  border: 0;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand);
  box-shadow: 0 8px 12px rgba(164, 0, 17, 0.22);
}
</style>
