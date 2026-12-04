<script setup lang="ts">
import { computed, onErrorCaptured, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import Shell from './components/Shell.vue'
import { useAuth, useUi } from './stores.ts'

const route = useRoute()
const auth = useAuth()
const ui = useUi()

const isPublic = computed(() => Boolean(route.meta.public))
const fatal = ref('')

onErrorCaptured((error) => {
  fatal.value = error instanceof Error ? error.message : String(error)
  console.error('[maleo] uncaught render error', error)
  return false
})

function reload(): void {
  window.location.reload()
}

onMounted(async () => {
  try {
    if (!auth.ready) await auth.bootstrap()
    void ui.refreshNotifications()
  } catch (error) {
    console.error('[maleo] bootstrap failed', error)
  }
})
</script>

<template>
  <div v-if="fatal" class="fatal">
    <div class="fatal__card">
      <h1>Something went wrong</h1>
      <p>The panel hit an unexpected error. Your data is safe.</p>
      <pre class="mono">{{ fatal }}</pre>
      <button class="btn" @click="reload">Reload panel</button>
    </div>
  </div>
  <RouterView v-else-if="isPublic" />
  <Shell v-else />
</template>

<style scoped>
.fatal {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: 24px;
}
.fatal__card {
  max-width: 520px;
  padding: 28px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(11, 94, 215, 0.15);
  box-shadow: 0 18px 50px rgba(15, 41, 92, 0.12);
  backdrop-filter: blur(18px) saturate(165%);
}
.fatal__card h1 { margin: 0 0 8px; font-size: 20px; color: #0f295c; }
.fatal__card p { margin: 0 0 12px; color: #475569; font-size: 14px; }
.fatal__card pre {
  padding: 10px;
  border-radius: 8px;
  background: rgba(11, 94, 215, 0.06);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
}
.btn {
  margin-top: 12px;
  padding: 9px 16px;
  border: none;
  border-radius: 10px;
  background: #0b5ed7;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}
</style>