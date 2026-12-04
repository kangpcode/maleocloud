<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string
    subtitle?: string
    accent?: 'none' | 'blue' | 'gold'
    dense?: boolean
    flush?: boolean
  }>(),
  { accent: 'none', dense: false, flush: false },
)
</script>

<template>
  <section :class="['m-card', `m-card--${accent}`, { 'm-card--dense': dense, 'm-card--flush': flush }]">
    <header v-if="title || $slots.actions || $slots.header" class="m-card__head">
      <slot name="header">
        <div class="m-card__titles">
          <h2 v-if="title">{{ title }}</h2>
          <p v-if="subtitle" class="m-card__sub">{{ subtitle }}</p>
        </div>
        <div v-if="$slots.actions" class="m-card__actions">
          <slot name="actions" />
        </div>
      </slot>
    </header>
    <div class="m-card__body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="m-card__foot">
      <slot name="footer" />
    </footer>
  </section>
</template>

<style scoped>
.m-card {
  position: relative;
  background: var(--glass);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-sm), inset 0 0 0 1px var(--glass-hairline);
  border-radius: var(--r-lg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.m-card::after {
  content: '';
  position: absolute;
  inset: 0 0 auto 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.9), transparent);
  pointer-events: none;
}

.m-card--blue::before,
.m-card--gold::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 3px;
}
.m-card--blue::before {
  background: linear-gradient(90deg, var(--maleo-blue), rgba(11, 94, 215, 0.15));
}
.m-card--gold::before {
  background: linear-gradient(90deg, var(--maleo-gold), rgba(250, 204, 21, 0.2));
}

.m-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 18px 20px 0;
}

.m-card__titles h2 {
  font-size: 1rem;
  font-weight: 700;
}

.m-card__sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.m-card__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.m-card__body {
  padding: 16px 20px 20px;
  min-width: 0;
  flex: 1 1 auto;
}

.m-card--dense .m-card__body {
  padding: 12px 14px 14px;
}

.m-card--flush .m-card__body {
  padding: 0;
}

.m-card__foot {
  padding: 12px 20px;
  border-top: 1px solid var(--glass-hairline);
  background: rgba(255, 255, 255, 0.28);
}

:root[data-theme='dark'] .m-card__foot {
  background: rgba(9, 22, 45, 0.4);
}

@media (max-width: 640px) {
  .m-card__head {
    padding: 15px 15px 0;
  }
  .m-card__body {
    padding: 13px 15px 16px;
  }
}
</style>
