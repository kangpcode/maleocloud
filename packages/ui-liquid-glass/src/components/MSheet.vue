<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    size?: 'sm' | 'md' | 'lg'
    dismissible?: boolean
  }>(),
  { size: 'md', dismissible: true },
)

const emit = defineEmits<{ close: [] }>()

const sheet = ref<HTMLElement | null>(null)
const dragY = ref(0)
const dragging = ref(false)
let startY = 0
let startTime = 0

function close() {
  if (props.dismissible) emit('close')
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}

function pointerDown(event: PointerEvent) {
  if (!props.dismissible) return
  dragging.value = true
  startY = event.clientY
  startTime = performance.now()
  ;(event.target as HTMLElement).setPointerCapture?.(event.pointerId)
}

function pointerMove(event: PointerEvent) {
  if (!dragging.value) return
  const delta = event.clientY - startY
  dragY.value = Math.max(0, delta)
}

function pointerUp() {
  if (!dragging.value) return
  dragging.value = false
  const elapsed = Math.max(1, performance.now() - startTime)
  const velocity = dragY.value / elapsed
  if (dragY.value > 120 || velocity > 0.6) {
    dragY.value = 0
    close()
  } else {
    dragY.value = 0
  }
}

watch(
  () => props.open,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
    if (open) requestAnimationFrame(() => sheet.value?.focus())
  },
)

onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <Transition name="m-sheet">
      <div v-if="open" class="m-sheet__scrim" @click.self="close">
        <div
          ref="sheet"
          :class="['m-sheet__panel', `m-sheet__panel--${size}`]"
          :style="{ transform: dragY ? `translateY(${dragY}px)` : undefined }"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          tabindex="-1"
        >
          <div
            class="m-sheet__handle"
            @pointerdown="pointerDown"
            @pointermove="pointerMove"
            @pointerup="pointerUp"
            @pointercancel="pointerUp"
          >
            <span />
          </div>
          <header class="m-sheet__head">
            <div>
              <h2 v-if="title">{{ title }}</h2>
              <p v-if="subtitle" class="m-sheet__sub">{{ subtitle }}</p>
            </div>
            <button v-if="dismissible" class="m-sheet__x" type="button" aria-label="Close" @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
              </svg>
            </button>
          </header>
          <div class="m-sheet__body scroll-thin">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="m-sheet__foot">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.m-sheet__scrim {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(8, 26, 61, 0.32);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.m-sheet__panel {
  width: min(560px, 100%);
  max-height: min(86vh, 780px);
  display: flex;
  flex-direction: column;
  background: var(--glass-strong);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-lg);
  outline: none;
  overflow: hidden;
  transition: transform var(--dur) var(--ease);
}

.m-sheet__panel--sm {
  width: min(420px, 100%);
}
.m-sheet__panel--lg {
  width: min(820px, 100%);
}

.m-sheet__handle {
  display: none;
}

.m-sheet__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px 6px;
}

.m-sheet__head h2 {
  font-size: 1.06rem;
}

.m-sheet__sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.m-sheet__x {
  border: 1px solid var(--glass-hairline);
  background: rgba(255, 255, 255, 0.5);
  color: var(--ink-soft);
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex: 0 0 auto;
}

.m-sheet__x:hover {
  color: var(--ink-brand);
  border-color: rgba(11, 94, 215, 0.3);
}

.m-sheet__body {
  padding: 14px 22px 20px;
  overflow-y: auto;
}

.m-sheet__foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 22px;
  border-top: 1px solid var(--glass-hairline);
  background: rgba(255, 255, 255, 0.3);
}

.m-sheet-enter-active,
.m-sheet-leave-active {
  transition: opacity var(--dur) var(--ease);
}
.m-sheet-enter-active .m-sheet__panel,
.m-sheet-leave-active .m-sheet__panel {
  transition: transform var(--dur-slow) var(--ease);
}
.m-sheet-enter-from,
.m-sheet-leave-to {
  opacity: 0;
}
.m-sheet-enter-from .m-sheet__panel {
  transform: translateY(18px) scale(0.985);
}
.m-sheet-leave-to .m-sheet__panel {
  transform: translateY(10px) scale(0.99);
}

@media (max-width: 760px) {
  .m-sheet__scrim {
    align-items: flex-end;
    padding: 0;
  }
  .m-sheet__panel {
    width: 100%;
    max-height: 92vh;
    border-radius: var(--r-xl) var(--r-xl) 0 0;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .m-sheet__handle {
    display: flex;
    justify-content: center;
    padding: 10px 0 2px;
    touch-action: none;
    cursor: grab;
  }
  .m-sheet__handle span {
    width: 42px;
    height: 4px;
    border-radius: 4px;
    background: rgba(107, 123, 150, 0.35);
  }
  .m-sheet-enter-from .m-sheet__panel,
  .m-sheet-leave-to .m-sheet__panel {
    transform: translateY(100%);
  }
  .m-sheet__foot {
    padding-bottom: calc(14px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
