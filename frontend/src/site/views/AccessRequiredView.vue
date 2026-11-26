<template>
  <main class="access-page">
    <section class="access-dialog">
      <h1>该功能需要注册申请后使用</h1>
      <p>提交注册信息，审核通过后即可使用智能对话与全部能力</p>
      <RouterLink to="/login">申请注册</RouterLink>
    </section>
  </main>
</template>
<style scoped>
.access-page {
  display: grid;
  min-height: 760px;
  place-items: center;
  background:
    linear-gradient(rgba(236, 233, 235, 0.75), rgba(236, 233, 235, 0.75)),
    repeating-linear-gradient(90deg, #fff 0 70px, #f5f3f4 70px 140px);
}
.access-dialog {
  width: min(650px, calc(100% - 36px));
  padding: 68px 58px;
  border-radius: 28px;
  background: #fff;
  box-shadow: 0 24px 70px rgba(30, 24, 27, 0.18);
  text-align: center;
}
.access-dialog h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 34px;
}
.access-dialog p {
  margin: 18px 0 34px;
  color: #7f797d;
}
.access-dialog a {
  display: inline-flex;
  min-width: 145px;
  min-height: 50px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: #fff;
  background: var(--color-brand);
  text-decoration: none;
}
</style>
