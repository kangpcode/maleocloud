<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Plus } from 'lucide-vue-next'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import { api, ApiError } from '../api.ts'
import { shortDate, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Task {
  id: string
  title: string
  description: string | null
  status: 'backlog' | 'in_progress' | 'review' | 'done'
  priority: 'low' | 'medium' | 'high' | 'critical'
  assignee_id: string | null
  assignee_name: string | null
  due_at: string | null
  source_type: string
  created_at: string
}

const ui = useUi()
const tasks = ref<Task[]>([])
const assignees = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const createOpen = ref(false)
const title = ref('')
const description = ref('')
const priority = ref<Task['priority']>('medium')
const assigneeId = ref('')
const dueAt = ref('')

const columns = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'review', label: 'Review / QA' },
  { key: 'done', label: 'Done' },
] as const

const grouped = computed(() => {
  const map: Record<string, Task[]> = { backlog: [], in_progress: [], review: [], done: [] }
  for (const task of tasks.value) map[task.status]?.push(task)
  return map
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ tasks: Task[]; assignees: { id: string; name: string }[] }>('/api/v1/ops/tasks')
    tasks.value = result.tasks
    assignees.value = result.assignees
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load tasks'
  } finally {
    loading.value = false
  }
}

async function move(task: Task, status: Task['status']): Promise<void> {
  if (task.status === status) return
  tasks.value = tasks.value.map((entry) => (entry.id === task.id ? { ...entry, status } : entry))
  try {
    await api(`/api/v1/ops/tasks/${task.id}`, { method: 'PATCH', body: { status } })
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Move failed', 'error')
    await load()
  }
}

async function create(): Promise<void> {
  if (title.value.trim().length < 3) return
  busy.value = true
  try {
    await api('/api/v1/ops/tasks', {
      body: {
        title: title.value.trim(),
        description: description.value || undefined,
        priority: priority.value,
        status: 'backlog',
        assigneeId: assigneeId.value || undefined,
        dueAt: dueAt.value || undefined,
      },
    })
    createOpen.value = false
    title.value = ''
    description.value = ''
    ui.toast('Task created', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Create failed', 'error')
  } finally {
    busy.value = false
  }
}

async function remove(task: Task): Promise<void> {
  if (!window.confirm(`Delete “${task.title}”?`)) return
  try {
    await api(`/api/v1/ops/tasks/${task.id}`, { method: 'DELETE' })
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Tasks Board</h1>
        <p>Operational work linked to incidents, tickets and milestones. Move a card to update the shared board.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" @click="createOpen = true">
          <template #icon><Plus :size="14" /></template>
          New task
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div v-if="loading" class="kanban">
      <div v-for="index in 4" :key="index" class="kanban__column"><div class="skeleton" style="height: 70px" /></div>
    </div>

    <div v-else class="kanban">
      <div v-for="column in columns" :key="column.key" class="kanban__column">
        <div class="kanban__head">
          <span>{{ column.label }}</span>
          <span class="kanban__count">{{ grouped[column.key]?.length ?? 0 }}</span>
        </div>

        <div
          v-for="task in grouped[column.key] ?? []"
          :key="task.id"
          class="task-card"
          draggable="true"
          @dragstart="($event as DragEvent).dataTransfer?.setData('text/plain', task.id)"
        >
          <div class="row-between" style="align-items: flex-start">
            <h4>{{ task.title }}</h4>
            <span class="dot" :class="`dot--${task.priority}`" :title="task.priority" />
          </div>
          <p v-if="task.description" class="tiny faint" style="margin-bottom: 7px">{{ task.description }}</p>
          <div class="task-card__meta">
            <span v-if="task.assignee_name" class="chip neutral">{{ task.assignee_name }}</span>
            <span v-if="task.source_type !== 'manual'" class="chip">{{ task.source_type }}</span>
            <span v-if="task.due_at" class="tiny faint">{{ shortDate(task.due_at) }}</span>
            <span class="tiny faint" style="margin-left: auto">{{ timeAgo(task.created_at) }}</span>
          </div>
          <div class="row" style="gap: 4px; margin-top: 8px; flex-wrap: wrap">
            <button
              v-for="target in columns"
              :key="target.key"
              class="move"
              :class="{ active: task.status === target.key }"
              type="button"
              :title="target.label"
              @click="move(task, target.key)"
            >
              {{ target.label.slice(0, 1) }}
            </button>
            <button class="move danger" type="button" title="Delete" @click="remove(task)">×</button>
          </div>
        </div>
      </div>
    </div>

    <MSheet :open="createOpen" title="New task" subtitle="Assignable to any internal staff account" @close="createOpen = false">
      <div class="stack-sm">
        <MField label="Title" for-id="task-title">
          <input id="task-title" v-model="title" class="input" placeholder="Rotate node TLS certificate" />
        </MField>
        <MField label="Description">
          <textarea v-model="description" class="textarea" rows="3" />
        </MField>
        <div class="grid grid-3">
          <MField label="Priority">
            <select v-model="priority" class="select">
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </MField>
          <MField label="Assignee">
            <select v-model="assigneeId" class="select">
              <option value="">Unassigned</option>
              <option v-for="person in assignees" :key="person.id" :value="person.id">{{ person.name }}</option>
            </select>
          </MField>
          <MField label="Due">
            <input v-model="dueAt" class="input" type="date" />
          </MField>
        </div>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="createOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="title.trim().length < 3" @click="create">Create task</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.move {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: 1px solid var(--glass-hairline);
  background: var(--glass-quiet);
  color: var(--ink-faint);
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  font-family: inherit;
}
.move.active {
  background: var(--maleo-blue);
  border-color: var(--maleo-blue);
  color: #fff;
}
.move.danger {
  margin-left: auto;
  color: var(--danger);
}
</style>
