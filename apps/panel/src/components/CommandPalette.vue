<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CornerDownLeft, LogOut, Moon, Search, Sun } from 'lucide-vue-next'
import { NAV_ITEMS } from '../navigation.ts'
import { useAuth, useUi } from '../stores.ts'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const router = useRouter()
const auth = useAuth()
const ui = useUi()

const query = ref('')
const cursor = ref(0)
const input = ref<HTMLInputElement | null>(null)

interface Command {
  id: string
  label: string
  hint: string
  run: () => void
}

const commands = computed<Command[]>(() => {
  const nav = NAV_ITEMS.filter((item) => {
    if (item.internal && !auth.isInternal) return false
    if (item.permission && !auth.has(item.permission)) return false
    return true
  }).map((item) => ({
    id: item.to,
    label: item.label,
    hint: item.section,
    run: () => void router.push(item.to),
  }))

  return [
    ...nav,
    {
      id: 'theme',
      label: ui.theme === 'light' ? 'Switch to Deep Cobalt glass' : 'Switch to Daylight glass',
      hint: 'Appearance',
      run: () => ui.toggleTheme(),
    },
    { id: 'logout', label: 'Sign out', hint: 'Account', run: () => void auth.logout().then(() => router.replace('/login')) },
  ]
})

const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return commands.value
  return commands.value.filter((command) => `${command.label} ${command.hint}`.toLowerCase().includes(term))
})

watch(
  () => props.open,
  async (open) => {
    if (open) {
      query.value = ''
      cursor.value = 0
      await nextTick()
      input.value?.focus()
    }
  },
)

watch(filtered, () => {
  cursor.value = 0
})

function close(): void {
  emit('update:open', false)
}

function run(command: Command | undefined): void {
  if (!command) return
  close()
  command.run()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown' || (event.key === 'n' && event.ctrlKey)) {
    event.preventDefault()
    cursor.value = (cursor.value + 1) % Math.max(1, filtered.value.length)
  } else if (event.key === 'ArrowUp' || (event.key === 'p' && event.ctrlKey)) {
    event.preventDefault()
    cursor.value = (cursor.value - 1 + filtered.value.length) % Math.max(1, filtered.value.length)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    run(filtered.value[cursor.value])
  } else if (event.key === 'Escape') {
    close()
  }
}

const iconFor = (id: string) => {
  if (id === 'theme') return Moon
  if (id === 'logout') return LogOut
  return Search
}
</script>

<template>
  <Teleport to="body">
    <Transition name="palette">
      <div v-if="open" class="palette__scrim" @click.self="close">
        <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
          <div class="palette__input">
            <Search :size="17" />
            <input
              ref="input"
              v-model="query"
              type="text"
              placeholder="Jump to a page, run an action…"
              aria-label="Search commands"
              @keydown="onKeydown"
            />
            <kbd>esc</kbd>
          </div>
          <div class="palette__list scroll-thin">
            <button
              v-for="(command, index) in filtered"
              :key="command.id"
              type="button"
              :class="['palette__item', { active: index === cursor }]"
              @mouseenter="cursor = index"
              @click="run(command)"
            >
              <component :is="iconFor(command.id)" :size="15" />
              <span class="grow">{{ command.label }}</span>
              <span class="palette__hint">{{ command.hint }}</span>
              <CornerDownLeft v-if="index === cursor" :size="13" class="faint" />
            </button>
            <p v-if="!filtered.length" class="muted small center" style="padding: 22px">
              No command matches “{{ query }}”.
            </p>
          </div>
          <footer class="palette__foot">
            <span><Sun :size="12" /> Daylight</span>
            <span><Moon :size="12" /> Deep cobalt</span>
            <span class="grow" />
            <span>↑↓ navigate · ↵ open</span>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.palette__scrim {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: clamp(40px, 12vh, 120px) 18px 18px;
  background: rgba(8, 26, 61, 0.32);
  backdrop-filter: blur(6px);
}

.palette {
  width: min(620px, 100%);
  border-radius: var(--r-lg);
  background: var(--glass-strong);
  backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}

.palette__input {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--glass-hairline);
  color: var(--ink-faint);
}

.palette__input input {
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 14.5px;
  color: var(--ink);
}

.palette__input kbd {
  font-family: var(--font-mono);
  font-size: 10.5px;
  border: 1px solid var(--glass-hairline);
  border-radius: 5px;
  padding: 2px 5px;
  color: var(--ink-faint);
}

.palette__list {
  max-height: min(52vh, 420px);
  overflow-y: auto;
  padding: 7px;
}

.palette__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  padding: 10px 11px;
  border-radius: 10px;
  border: 0;
  background: transparent;
  color: var(--ink-soft);
  font-size: 13.5px;
  font-family: inherit;
  cursor: pointer;
}

.palette__item.active {
  background: rgba(11, 94, 215, 0.1);
  color: var(--ink-brand);
}

.palette__hint {
  font-size: 11px;
  color: var(--ink-faint);
}

.palette__foot {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 9px 16px;
  border-top: 1px solid var(--glass-hairline);
  font-size: 10.5px;
  color: var(--ink-faint);
}
.palette__foot span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.palette-enter-active,
.palette-leave-active {
  transition: opacity var(--dur-fast) var(--ease);
}
.palette-enter-active .palette,
.palette-leave-active .palette {
  transition: transform var(--dur) var(--ease);
}
.palette-enter-from,
.palette-leave-to {
  opacity: 0;
}
.palette-enter-from .palette {
  transform: translateY(-10px) scale(0.985);
}
</style>
