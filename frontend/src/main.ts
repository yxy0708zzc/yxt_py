import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import App from './App.vue'
import router from './router'
import { showBusyPage } from './shared/utils/pageRecovery'

const app = createApp(App)
app.config.errorHandler = (error) => {
  console.error('页面运行异常', error)
  showBusyPage()
}

app.use(createPinia())
app.use(router)
app.mount('#app')
