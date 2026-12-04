<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold'
    size?: 'sm' | 'md' | 'lg'
    type?: 'button' | 'submit'
    block?: boolean
    disabled?: boolean
    loading?: boolean
  }>(),
  {
    variant: 'primary',
    size: 'md',
    type: 'button',
    block: false,
    disabled: false,
    loading: false,
  },
)
</script>

<template>
  <button
    :type="type"
    :disabled="disabled || loading"
    :class="['m-btn', `m-btn--${variant}`, `m-btn--${size}`, { 'm-btn--block': block, 'm-btn--busy': loading }]"
  >
    <span v-if="loading" class="m-btn__spinner" aria-hidden="true" />
    <slot name="icon" />
    <span class="m-btn__label"><slot /></span>
  </button>
</template>

<style scoped>
.m-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-family: var(--font-body);
  font-weight: 640;
  font-size: 13.5px;
  border-radius: var(--r-sm);
  border: 1px solid transparent;
  padding: 0 16px;
  height: 40px;
  cursor: pointer;
  transition:
    transform var(--dur-fast) var(--ease),
    box-shadow var(--dur-fast) var(--ease),
    background var(--dur-fast) var(--ease-swift),
    border-color var(--dur-fast) var(--ease-swift),
    color var(--dur-fast) var(--ease-swift);
  white-space: nowrap;
  user-select: none;
}

.m-btn:active:not(:disabled) {
  transform: translateY(1px) scale(0.995);
}

.m-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.m-btn--block {
  width: 100%;
}

.m-btn--primary {
  background: linear-gradient(180deg, #1668e3, var(--maleo-blue));
  color: #fff;
  box-shadow: var(--shadow-brand), inset 0 1px 0 rgba(255, 255, 255, 0.24);
}
.m-btn--primary:hover:not(:disabled) {
  background: linear-gradient(180deg, var(--maleo-blue), var(--maleo-blue-hover));
}

.m-btn--gold {
  background: linear-gradient(180deg, var(--maleo-gold-bright), var(--maleo-gold));
  color: #3a2604;
  box-shadow: 0 10px 24px rgba(245, 158, 11, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.4);
}
.m-btn--gold:hover:not(:disabled) {
  filter: brightness(1.03);
}

.m-btn--secondary {
  background: var(--glass-strong);
  border-color: var(--glass-hairline);
  color: var(--ink);
  box-shadow: var(--shadow-xs);
}
.m-btn--secondary:hover:not(:disabled) {
  border-color: rgba(11, 94, 215, 0.3);
  color: var(--ink-brand);
}

.m-btn--ghost {
  background: transparent;
  color: var(--ink-soft);
}
.m-btn--ghost:hover:not(:disabled) {
  background: rgba(11, 94, 215, 0.08);
  color: var(--ink-brand);
}


.m-btn--danger {
  background: var(--danger);
  color: #fff;
  box-shadow: 0 10px 22px rgba(239, 68, 68, 0.22);
}

.m-btn--sm {
  height: 32px;
  padding: 0 12px;
  font-size: 12.5px;
  border-radius: var(--r-xs);
}
.m-btn--lg {
  height: 48px;
  padding: 0 22px;
  font-size: 15px;
  border-radius: var(--r-md);
}

.m-btn__label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.m-btn__spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: mspin 700ms linear infinite;
}

@keyframes mspin {
  to {
    transform: rotate(360deg);
  }
}
</style>
