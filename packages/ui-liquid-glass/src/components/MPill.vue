<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ status: string; label?: string; dot?: boolean }>()

const TONES: Record<string, string> = {
  ready: 'ok',
  active: 'ok',
  paid: 'ok',
  online: 'ok',
  approved: 'ok',
  resolved: 'ok',
  done: 'ok',
  success: 'ok',
  attending: 'ok',
  building: 'gold',
  queued: 'gold',
  pending: 'gold',
  review: 'gold',
  in_progress: 'gold',
  investigating: 'gold',
  identified: 'gold',
  monitoring: 'gold',
  scheduled: 'info',
  preview: 'info',
  draft: 'neutral',
  backlog: 'neutral',
  suspended: 'danger',
  failed: 'danger',
  down: 'danger',
  rejected: 'danger',
  critical: 'danger',
  expired: 'danger',
}

const tone = computed(() => TONES[props.status] ?? 'neutral')
const text = computed(() => (props.label ?? props.status).replace(/_/g, ' '))
</script>

<template>
  <span :class="['m-pill', `m-pill--${tone}`]">
    <span v-if="dot" class="m-pill__dot" aria-hidden="true" />
    {{ text }}
  </span>
</template>

<style scoped>
.m-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: var(--r-pill);
  font-size: 11.5px;
  font-weight: 640;
  letter-spacing: 0.015em;
  text-transform: capitalize;
  border: 1px solid transparent;
  white-space: nowrap;
}

.m-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 2px currentColor;
  opacity: 0.75;
}

.m-pill--ok {
  background: var(--success-soft);
  color: var(--success-deep);
  border-color: rgba(16, 185, 129, 0.24);
}
.m-pill--gold {
  background: var(--maleo-gold-soft);
  color: var(--maleo-gold-deep);
  border-color: rgba(245, 158, 11, 0.3);
}
.m-pill--danger {
  background: var(--danger-soft);
  color: var(--danger-deep);
  border-color: rgba(239, 68, 68, 0.26);
}
.m-pill--info {
  background: var(--maleo-blue-soft);
  color: var(--ink-brand);
  border-color: rgba(11, 94, 215, 0.2);
}
.m-pill--neutral {
  background: rgba(107, 123, 150, 0.12);
  color: var(--ink-soft);
  border-color: rgba(107, 123, 150, 0.2);
}

</style>
