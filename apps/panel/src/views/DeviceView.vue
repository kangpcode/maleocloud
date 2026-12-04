<script setup lang="ts">
import { ref } from 'vue'
import { CheckCircle2, Terminal } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import { api, ApiError } from '../api.ts'
import { useUi } from '../stores.ts'

const ui = useUi()
const code = ref('')
const busy = ref(false)
const done = ref(false)
const error = ref('')

async function approve(): Promise<void> {
  if (code.value.trim().length < 6) return
  busy.value = true
  error.value = ''
  try {
    await api('/api/v1/auth/device/approve', { body: { userCode: code.value.trim().toUpperCase() } })
    done.value = true
    ui.toast('Device authorized', 'ok')
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Authorization failed'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="stack" style="max-width: 560px; margin: 0 auto">
    <MCard title="Authorize device" subtitle="Approve the code shown by maleo login" accent="blue">
      <div v-if="done" class="stack-sm">
        <div class="alert alert--ok">
          <CheckCircle2 :size="16" />
          <span>The device can now fetch its token. Return to your terminal.</span>
        </div>
        <div class="row">
          <Terminal :size="15" class="muted" />
          <span class="mono small">maleo deploy --prod</span>
        </div>
      </div>
      <div v-else class="stack-sm">
        <div class="row" style="gap: 10px">
          <Terminal :size="18" class="muted" />
          <p class="small muted">
            The CLI prints an eight-character code. Confirming it grants a scoped, 30-day API token bound to your
            permissions.
          </p>
        </div>
        <MField label="Device code" for-id="device-code">
          <input
            id="device-code"
            v-model="code"
            class="input mono"
            placeholder="ABCD-2345"
            style="letter-spacing: 0.12em; text-transform: uppercase"
            @keyup.enter="approve"
          />
        </MField>
        <p v-if="error" class="alert alert--error">{{ error }}</p>
        <div class="row" style="justify-content: flex-end">
          <MButton :loading="busy" :disabled="code.trim().length < 6" @click="approve">Authorize</MButton>
        </div>
      </div>
    </MCard>
  </div>
</template>
