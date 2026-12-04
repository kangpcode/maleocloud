<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    values: number[]
    height?: number
    stroke?: string
    fill?: boolean
    label?: string
  }>(),
  { height: 48, stroke: 'var(--maleo-blue)', fill: true },
)

const W = 320

const bounds = computed(() => {
  const values = props.values.length ? props.values : [0]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  return { min, span, count: values.length }
})

const points = computed(() => {
  const { min, span, count } = bounds.value
  const stepX = count > 1 ? W / (count - 1) : W
  return props.values.map((value, index) => {
    const x = count > 1 ? index * stepX : W / 2
    const y = props.height - ((value - min) / span) * (props.height - 6) - 3
    return [Number(x.toFixed(2)), Number(y.toFixed(2))] as const
  })
})

const line = computed(() => points.value.map(([x, y]) => `${x},${y}`).join(' '))

const area = computed(() => {
  if (!points.value.length) return ''
  const [first] = points.value
  const [last] = points.value.slice(-1)
  return `${first![0]},${props.height} ${line.value} ${last![0]},${props.height}`
})

const gradientId = `spark-${Math.random().toString(36).slice(2, 9)}`
</script>

<template>
  <div class="m-spark">
    <svg
      :viewBox="`0 0 ${W} ${height}`"
      :style="{ height: `${height}px` }"
      preserveAspectRatio="none"
      role="img"
      :aria-label="label ?? 'Metric trend'"
    >
      <defs>
        <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" :stop-color="stroke" stop-opacity="0.28" />
          <stop offset="100%" :stop-color="stroke" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <polygon v-if="fill && area" :points="area" :fill="`url(#${gradientId})`" />
      <polyline
        :points="line"
        fill="none"
        :stroke="stroke"
        stroke-width="1.8"
        stroke-linejoin="round"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  </div>
</template>

<style scoped>
.m-spark {
  width: 100%;
  line-height: 0;
}
.m-spark svg {
  width: 100%;
  display: block;
  overflow: visible;
}
</style>
