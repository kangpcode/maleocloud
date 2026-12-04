<script setup lang="ts">
withDefaults(
  defineProps<{
    label: string
    value: string | number
    unit?: string
    hint?: string
    trend?: number | null
    tone?: 'default' | 'blue' | 'gold'
  }>(),
  { tone: 'default', trend: null },
)
</script>

<template>
  <div :class="['m-stat', `m-stat--${tone}`]">
    <div class="m-stat__label">{{ label }}</div>
    <div class="m-stat__value">
      <span class="m-stat__num">{{ value }}</span>
      <span v-if="unit" class="m-stat__unit">{{ unit }}</span>
    </div>
    <div class="m-stat__foot">
      <span v-if="trend !== null" :class="['m-stat__trend', trend >= 0 ? 'up' : 'down']">
        {{ trend >= 0 ? '+' : '' }}{{ trend }}%
      </span>
      <span v-if="hint" class="m-stat__hint">{{ hint }}</span>
    </div>
  </div>
</template>

<style scoped>
.m-stat {
  position: relative;
  padding: 16px 18px;
  border-radius: var(--r-md);
  background: var(--glass-strong);
  border: 1px solid var(--glass-hairline);
  box-shadow: var(--shadow-xs);
  min-width: 0;
  overflow: hidden;
}

.m-stat--blue {
  background: linear-gradient(150deg, rgba(11, 94, 215, 0.1), var(--glass-strong) 62%);
  border-color: rgba(11, 94, 215, 0.18);
}

.m-stat--gold {
  background: linear-gradient(150deg, rgba(250, 204, 21, 0.16), var(--glass-strong) 62%);
  border-color: rgba(245, 158, 11, 0.22);
}

.m-stat__label {
  font-size: 11.5px;
  font-weight: 640;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

.m-stat__value {
  display: flex;
  align-items: baseline;
  gap: 5px;
  margin-top: 6px;
}

.m-stat__num {
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.1vw, 1.75rem);
  font-weight: 700;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.m-stat__unit {
  font-size: 12px;
  color: var(--ink-muted);
  font-weight: 600;
}

.m-stat__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  min-height: 16px;
}

.m-stat__trend {
  font-size: 11.5px;
  font-weight: 680;
  padding: 1px 6px;
  border-radius: var(--r-pill);
}
.m-stat__trend.up {
  color: var(--success-deep);
  background: var(--success-soft);
}
.m-stat__trend.down {
  color: var(--danger-deep);
  background: var(--danger-soft);
}

.m-stat__hint {
  font-size: 11.5px;
  color: var(--ink-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Compact metric cards on phones so a 2-up row of KPIs fits above the fold. */
@media (max-width: 760px) {
  .m-stat {
    padding: 12px 14px;
  }
  .m-stat__value {
    margin-top: 3px;
  }
  .m-stat__num {
    font-size: 1.3rem;
  }
  .m-stat__foot {
    margin-top: 4px;
  }
  .m-stat__hint {
    white-space: normal;
  }
}
</style>
