<script setup lang="ts">
withDefaults(defineProps<{ title: string; description?: string; compact?: boolean }>(), {
  compact: false,
})
</script>

<template>
  <div :class="['m-empty', { 'm-empty--compact': compact }]">
    <div class="m-empty__icon" aria-hidden="true">
      <slot name="icon">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6">
          <path d="M4 7h16M4 12h16M4 17h9" stroke-linecap="round" />
        </svg>
      </slot>
    </div>
    <h3>{{ title }}</h3>
    <p v-if="description" class="muted small">{{ description }}</p>
    <div v-if="$slots.action" class="m-empty__action">
      <slot name="action" />
    </div>
  </div>
</template>

<style scoped>
.m-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: 40px 20px;
}

.m-empty--compact {
  padding: 22px 14px;
}

.m-empty__icon {
  width: 46px;
  height: 46px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  color: var(--maleo-blue);
  background: linear-gradient(160deg, rgba(11, 94, 215, 0.12), rgba(250, 204, 21, 0.14));
  border: 1px solid var(--glass-hairline);
  margin-bottom: 4px;
}

.m-empty h3 {
  font-size: 0.95rem;
}

.m-empty p {
  max-width: 42ch;
}

.m-empty__action {
  margin-top: 10px;
}
</style>
