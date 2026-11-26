<template>
  <main class="rejected-page page-container">
    <RouterLink to="/notifications">← 返回消息中心</RouterLink>
    <article>
      <h1>资质审核未通过</h1>
      <p><strong>尊敬的用户，您提交的资质审核材料未通过本次审核。</strong></p>
      <p>
        未通过原因可能为：证件照片不清晰、材料不齐全，或与填写信息不一致。您可以登录账号，进入「个人中心－资质认证」页面，根据系统提示补充或重新上传相关材料后再次提交。我们会在
        1–3 个工作日内完成复核。
      </p>
      <p><strong>由此给您带来的不便，敬请谅解，感谢您的理解与配合。</strong></p>
      <RouterLink class="rejected-action" to="/qualification/edit">编辑信息并重新提交</RouterLink>
    </article>
  </main>
</template>

<style scoped>
.rejected-page {
  min-height: 760px;
  padding-block: 46px 110px;
  background: #fff;
}
.rejected-page > a {
  color: #3d383b;
  font-size: 14px;
  text-decoration: none;
}
.rejected-page article {
  width: min(1040px, 100%);
  margin: 70px auto 0;
}
.rejected-page h1 {
  margin: 0 0 72px;
  font-family: var(--serif);
  font-size: 42px;
  text-align: center;
}
.rejected-page p {
  margin: 0 0 26px;
  color: #3f3a3d;
  font-size: 15px;
  line-height: 2;
}
.rejected-action {
  display: inline-flex;
  min-height: 48px;
  align-items: center;
  margin-top: 12px;
  padding: 0 26px;
  border-radius: 999px;
  color: #fff !important;
  background: var(--color-brand);
}
</style>
