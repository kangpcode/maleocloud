<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import Shell from './components/Shell.vue'
import { useAuth, useUi } from './stores.ts'

const route = useRoute()
const auth = useAuth()
const ui = useUi()

const isPublic = computed(() => Boolean(route.meta.public))

onMounted(async () => {
  if (!auth.ready) await auth.bootstrap()
  void ui.refreshNotifications()
})
</script>

<template>
  <RouterView v-if="isPublic" />
  <Shell v-else />
</template>
