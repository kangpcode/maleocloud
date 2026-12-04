import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import App from './App.vue'
import { router } from './router.ts'
import '@maleo/ui/tokens.css'
import '@maleo/ui/glass.css'
import './styles/app.css'

const app = createApp(App)
const pinia = createPinia()
// Set the active Pinia before the router's initial navigation runs its guards,
// so stores resolve even if module/HMR ordering is unusual.
setActivePinia(pinia)
app.use(pinia)
app.use(router)

// Wait for the initial route (and its lazily imported view) before mounting, so
// the shell never paints with an empty content area. The #app boot splash in
// index.html covers this window.
const mounted = router.isReady().catch(() => undefined)
const fallback = new Promise<void>((resolve) => window.setTimeout(resolve, 4000))
void Promise.race([mounted, fallback]).then(() => app.mount('#app'))

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => undefined)
  })
}
