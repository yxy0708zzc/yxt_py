<script setup lang="ts">
import { computed, ref, onMounted, toRef, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { readProfileDetails, saveProfileDetails, loadProfileDetails } from '../../shared/utils/profileData'
import {
  LocalAuthError,
  localAuthRequest,
  type QualifiedCommunity,
  type QualificationRequest,
} from '../../shared/api/localAuth'
import { useAuthStore } from '../../shared/stores/auth'
import { usePageDraft } from '../../shared/utils/pageDraft'

const route = useRoute()
const profile = readProfileDetails()
const isRegister = route.path === '/register'
const auth = useAuthStore()
const communities = ref<QualifiedCommunity[]>([])
const owner = auth.user?.id
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})
const qualificationDraft = usePageDraft(isRegister ? 'registration' : 'qualification', () => ({
  name: isRegister ? '' : profile.name || '',
  organization: isRegister ? '' : profile.organization || '',
  email: isRegister ? '' : profile.email || '',
  phone: isRegister ? '' : profile.phone || '',
  communityId: auth.user?.communityId || '',
  submitted: false,
}))
const form = qualificationDraft.form
const communityId = toRef(form, 'communityId')
const submitted = toRef(form, 'submitted')
if (!isRegister) submitted.value = auth.user?.qualification === 'pending'
onMounted(async () => {
  if (isRegister) return
  // 用后端已保存的个人资料补空（只填空白栏，不覆盖用户已输入的内容）
  const remote = await loadProfileDetails()
  if (disposed || auth.user?.id !== owner) return
  if (remote) {
    if (!form.name) form.name = remote.name
    if (!form.organization) form.organization = remote.organization
    if (!form.email) form.email = remote.email
    if (!form.phone) form.phone = remote.phone
  }
  try {
    const [places, status] = await Promise.all([
      localAuthRequest<{ communities: QualifiedCommunity[] }>('qualification/communities'),
      localAuthRequest<{ requests: QualificationRequest[] }>('qualification/me'),
    ])
    if (disposed || auth.user?.id !== owner) return
    // A rejected application is editable again, not a cached "already submitted" page.
    submitted.value = auth.user?.qualification === 'pending'
    communities.value = places.communities
    if (!communityId.value && status.requests[0]?.community_id)
      communityId.value = status.requests[0].community_id
  } catch (error) {
    phoneError.value = error instanceof Error ? error.message : '社区读取失败'
  }
})
const phoneError = ref('')
// 密码不进 usePageDraft 草稿，避免落 localStorage
const password = ref('')
const password2 = ref('')
const passwordError = ref('')
const busy = ref(false)
const isEdit = computed(() => route.name === 'qualification-edit')

async function submit() {
  if (busy.value || submitted.value) return
  phoneError.value = ''
  passwordError.value = ''
  if (!/^1\d{10}$/.test(form.phone.trim())) {
    phoneError.value = '请输入正确的 11 位手机号'
    return
  }
  if (isRegister) {
    if (password.value.length < 6) {
      passwordError.value = '初始密码至少 6 位'
      return
    }
    if (password.value !== password2.value) {
      passwordError.value = '两次输入的密码不一致'
      return
    }
  }
  busy.value = true
  try {
    await localAuthRequest(isRegister ? 'applications' : 'qualification/submit', {
      ...form,
      communityId: communityId.value,
      ...(isRegister ? { password: password.value } : {}),
    })
    submitted.value = true
    if (disposed || auth.user?.id !== owner) return
    if (!isRegister) {
      saveProfileDetails({ ...profile, ...form })
      await auth.verifySession()
    }
  } catch (error) {
    if (
      error instanceof LocalAuthError &&
      error.status === 409 &&
      /已有待(?:核验|审核)申请/.test(error.message)
    ) {
      submitted.value = true
      if (!isRegister && !disposed && auth.user?.id === owner) await auth.verifySession()
      return
    }
    phoneError.value = error instanceof Error ? error.message : '申请失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="qualification-page page-container">
    <RouterLink class="qualification-back" :to="isRegister ? '/login' : '/profile'"
      >← {{ isRegister ? '返回登录' : '返回个人中心' }}</RouterLink
    >
    <section class="qualification-card">
      <template v-if="!isEdit || submitted">
        <h1>
          {{ submitted ? '申请已提交，等待审核' : isRegister ? '欢迎使用亿心通' : '提交资质核验' }}
        </h1>
        <p class="qualification-subtitle">
          {{
            submitted
              ? isRegister
                ? '申请已提交，等待管理员审核。通过后即可用你设置的账号与密码登录。'
                : '资质申请已提交给管理员，核验通过后可上传案例并点亮本人社区。'
              : isRegister
                ? '请填写真实联系信息并设置初始密码，审核通过后即可登录'
                : '请填写身份信息与所属社区，只有管理员可以核验通过'
          }}
        </p>
      </template>
      <h1 v-else>请编辑信息重新提交</h1>
      <template v-if="submitted">
        <RouterLink class="local-primary" :to="isRegister ? '/login' : '/profile'">{{
          isRegister ? '返回账户登录' : '返回个人中心'
        }}</RouterLink>
        <button
          v-if="isRegister"
          type="button"
          class="profile-outline-button"
          @click="qualificationDraft.clear()"
        >
          填写另一份申请
        </button>
      </template>
      <form v-else @submit.prevent="submit">
        <label
          ><span>姓名：</span><input v-model.trim="form.name" required placeholder="请输入真实姓名"
        /></label>
        <label
          ><span>单位：</span
          ><input v-model.trim="form.organization" required placeholder="请输入所在单位"
        /></label>
        <label
          ><span>邮箱：</span
          ><input v-model.trim="form.email" required type="email" placeholder="请输入联系邮箱"
        /></label>
        <label
          ><span>电话：</span
          ><span
            ><input
              v-model.trim="form.phone"
              required
              maxlength="11"
              inputmode="numeric"
              :class="{ 'is-error': phoneError }"
              placeholder="请输入手机号"
            /><small v-if="phoneError" role="alert">{{ phoneError }}</small></span
          ></label
        >
        <label v-if="isRegister"
          ><span>初始密码：</span
          ><span
            ><input
              v-model="password"
              required
              type="password"
              minlength="6"
              autocomplete="new-password"
              :class="{ 'is-error': passwordError }"
              placeholder="至少 6 位"
            /><small v-if="passwordError" role="alert">{{ passwordError }}</small></span
          ></label
        >
        <label v-if="isRegister"
          ><span>确认密码：</span
          ><input
            v-model="password2"
            required
            type="password"
            minlength="6"
            autocomplete="new-password"
            placeholder="再输入一次"
        /></label>
        <label v-if="!isRegister"
          ><span>所属社区：</span
          ><select v-model="communityId" required aria-label="待核验绑定社区">
            <option value="">请选择您的社区</option>
            <option v-for="community in communities" :key="community.id" :value="community.id">
              {{ community.name }}（{{ community.regionCode }}）
            </option>
          </select></label
        >
        <div class="qualification-actions">
          <p v-if="phoneError" class="local-error" role="alert">{{ phoneError }}</p>
          <button type="submit" :disabled="busy">{{ busy ? '提交中…' : '提交信息' }}</button
          ><RouterLink :to="isRegister ? '/login' : '/profile'">取消</RouterLink>
        </div>
      </form>
    </section>
  </main>
</template>

<style scoped>
.qualification-page {
  min-height: 760px;
  padding-block: 46px 110px;
  background: #fff;
}
.qualification-back {
  color: #3d383b;
  font-size: 14px;
  text-decoration: none;
}
.qualification-card {
  width: min(660px, 100%);
  margin: 72px auto 0;
}
.qualification-card h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 38px;
  font-weight: 900;
  text-align: center;
}
.qualification-subtitle {
  margin: 18px 0 44px;
  color: var(--color-brand);
  font-size: 17px;
  font-weight: 650;
  text-align: center;
}
.qualification-card form {
  display: grid;
  gap: 22px;
  margin-top: 42px;
}
.qualification-card label {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  font-size: 14px;
  font-weight: 600;
}
.qualification-card label > span:first-child {
  padding-top: 14px;
  text-align: right;
}
.qualification-card input,
.qualification-card select {
  width: 100%;
  min-height: 48px;
  padding: 0 14px;
  border: 1px solid #d8d4d6;
  border-radius: 8px;
  outline: none;
  font: inherit;
}
.qualification-card input:focus {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px rgba(146, 3, 3, 0.08);
}
.qualification-card input.is-error {
  border-color: #b91d28;
  color: #a31520;
}
.qualification-card small {
  display: block;
  margin-top: 6px;
  color: #b91d28;
  font-size: 12px;
}
.qualification-actions {
  display: flex;
  justify-content: center;
  gap: 14px;
  margin-top: 20px;
}
.qualification-actions button,
.qualification-actions a {
  display: inline-flex;
  min-width: 118px;
  min-height: 48px;
  align-items: center;
  justify-content: center;
  border: 1px solid #e0dcde;
  border-radius: 999px;
  background: #fff;
  color: #2e292c;
  text-decoration: none;
}
.qualification-actions button {
  border: 0;
  color: #fff;
  background: var(--color-brand);
  box-shadow: 0 8px 12px rgba(164, 0, 17, 0.22);
  cursor: pointer;
}
@media (max-width: 600px) {
  .qualification-card {
    margin-top: 48px;
  }
  .qualification-card h1 {
    font-size: 30px;
  }
  .qualification-card label {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .qualification-card label > span:first-child {
    padding: 0;
    text-align: left;
  }
}
</style>
