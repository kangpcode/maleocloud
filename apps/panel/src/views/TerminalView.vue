<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Play, RefreshCw, ServerCog, Terminal } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { useUi } from '../stores.ts'

interface ConsoleInfo {
  projectId: string
  projectName: string
  ready: boolean
  commands: string[]
  maleod: { connected: boolean; socket: string }
  note: string
}

interface RunResult {
  output: string
  error?: string
  exitCode: number
  durationMs: number
  cwd?: string
}

interface Line {
  kind: 'prompt' | 'out' | 'err' | 'meta'
  text: string
}

const ui = useUi()
const projects = ref<{ id: string; name: string; active_deployment_id: string | null }[]>([])
const projectId = ref('')
const info = ref<ConsoleInfo | null>(null)
const loading = ref(true)
const error = ref('')
const command = ref('')
const running = ref(false)
const lines = ref<Line[]>([])
const history = ref<string[]>([])
const historyIndex = ref(-1)
const output = ref<HTMLElement | null>(null)

const ready = computed(() => Boolean(info.value?.ready))

function push(line: Line): void {
  lines.value.push(line)
  if (lines.value.length > 400) lines.value = lines.value.slice(-400)
}

async function scrollToEnd(): Promise<void> {
  await nextTick()
  if (output.value) output.value.scrollTop = output.value.scrollHeight
}

async function loadProjects(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ projects: { id: string; name: string; active_deployment_id: string | null }[] }>('/api/v1/projects')
    projects.value = result.projects
    projectId.value ||= result.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load projects'
  } finally {
    loading.value = false
  }
}

async function loadConsole(): Promise<void> {
  lines.value = []
  info.value = null
  if (!projectId.value) return
  try {
    info.value = await api<ConsoleInfo>(`/api/v1/projects/${projectId.value}/console`)
    push({ kind: 'meta', text: info.value.note })
    push({ kind: 'meta', text: `allowed commands: ${info.value.commands.join(', ')} — type help` })
    push({ kind: 'meta', text: `interactive PTY: ${info.value.maleod.connected ? 'available via maleod' : 'unavailable (maleod not connected)'}` })
  } catch (caught) {
    push({ kind: 'err', text: caught instanceof ApiError ? caught.message : 'Could not open the console' })
  }
  await scrollToEnd()
}

function parseCommand(input: string): { command: string; args: string[] } {
  const parts = input.trim().split(/\s+/).filter(Boolean)
  return { command: parts[0] ?? '', args: parts.slice(1) }
}

async function submit(): Promise<void> {
  const input = command.value.trim()
  if (!input || running.value) return
  command.value = ''
  history.value.push(input)
  historyIndex.value = -1
  push({ kind: 'prompt', text: input })

  const parsed = parseCommand(input)
  if (parsed.command === 'clear') {
    lines.value = []
    return
  }

  running.value = true
  try {
    const result = await api<RunResult>(`/api/v1/projects/${projectId.value}/console`, { body: parsed })
    if (result.output) push({ kind: 'out', text: result.output.trimEnd() })
    if (result.error) push({ kind: 'err', text: result.error.trimEnd() })
    push({ kind: 'meta', text: `exit ${result.exitCode} · ${result.durationMs} ms` })
  } catch (caught) {
    push({ kind: 'err', text: caught instanceof ApiError ? caught.message : 'Command failed' })
  } finally {
    running.value = false
    await scrollToEnd()
  }
}

function recall(direction: -1 | 1): void {
  if (!history.value.length) return
  if (historyIndex.value === -1) historyIndex.value = history.value.length
  historyIndex.value = Math.min(history.value.length, Math.max(0, historyIndex.value + direction))
  command.value = history.value[historyIndex.value] ?? ''
}

// Loading a project list sets projectId, which triggers loadConsole exactly once.
watch(projectId, loadConsole)

onMounted(loadProjects)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Terminal</h1>
        <p>
          Inspect the active production artifact on the control plane with a fixed set of read-only commands. Full
          interactive shells run on runtime nodes under maleod.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="loadProjects">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <MCard title="Artifact console" :subtitle="info?.projectName ?? 'Select a project'" flush>
      <div class="console-picker">
        <label class="tiny faint" for="console-project">Project</label>
        <select id="console-project" v-model="projectId" class="select" aria-label="Project">
          <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
        </select>
      </div>

      <div class="console-head">
        <span :class="['chip', ready ? 'ok' : 'neutral']">{{ ready ? 'deployment ready' : 'no active deployment' }}</span>
        <span :class="['chip', info?.maleod.connected ? 'ok' : 'gold']">
          <ServerCog :size="12" />
          {{ info?.maleod.connected ? 'maleod connected' : 'maleod offline' }}
        </span>
        <span class="tiny faint mono grow truncate">{{ info?.maleod.socket }}</span>
      </div>

      <div ref="output" class="terminal mono-block" role="log" aria-live="polite">
        <div v-for="(line, index) in lines" :key="index" :class="['term-line', `term-line--${line.kind}`]">
          <span v-if="line.kind === 'prompt'" class="term-prompt">$</span>
          <span class="term-text">{{ line.text }}</span>
        </div>
        <p v-if="!lines.length" class="tiny faint">Waiting for a command…</p>
      </div>

      <div class="console-input">
        <Terminal :size="15" class="muted" />
        <span class="mono tiny faint prompt">{{ info?.projectName ?? 'project' }}:~$</span>
        <input
          v-model="command"
          class="input mono"
          placeholder="ls -la"
          aria-label="Console command"
          :disabled="!ready"
          spellcheck="false"
          @keyup.enter="submit"
          @keydown.up.prevent="recall(-1)"
          @keydown.down.prevent="recall(1)"
        />
        <MButton size="sm" :loading="running" :disabled="!ready || !command.trim()" @click="submit">
          <template #icon><Play :size="13" /></template>
          Run
        </MButton>
      </div>

      <div v-if="!ready && !loading" class="console-empty">
        <MEmpty
          title="Promote a deployment first"
          description="The console inspects the artifact tree of the active production deployment."
          compact
        />
      </div>
    </MCard>

    <MCard title="Why read-only?" subtitle="Isolation model on this host">
      <p class="small muted">
        The control plane never runs tenant code or an unrestricted shell: only <span class="mono">ls</span>,
        <span class="mono">cat</span>, <span class="mono">head</span>, <span class="mono">tail</span>,
        <span class="mono">wc</span>, <span class="mono">du</span>, <span class="mono">stat</span>,
        <span class="mono">file</span>, <span class="mono">grep</span> and <span class="mono">find</span> are executed,
        with arguments validated against traversal, inside the artifact directory only. Every run is written to the audit
        log. An interactive PTY requires maleod, which supervises the tenant cgroup.
      </p>
    </MCard>
  </div>
</template>

<style scoped>
.console-picker {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}

.console-picker select {
  max-width: 280px;
}

.console-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}

.terminal {
  margin: 0;
  border-radius: 0;
  max-height: 420px;
  min-height: 220px;
  overflow-y: auto;
}

.term-line {
  display: flex;
  gap: 8px;
  white-space: pre-wrap;
  word-break: break-word;
}

.term-line--prompt {
  color: #93c5fd;
}
.term-line--err {
  color: #fca5a5;
}
.term-line--meta {
  color: #94a3b8;
}

.term-prompt {
  color: #facc15;
}

.console-input {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--glass-hairline);
  flex-wrap: wrap;
}

.console-input .prompt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 160px;
}

.console-input .input {
  flex: 1 1 160px;
  min-width: 0;
  width: auto;
}

.console-empty {
  border-top: 1px solid var(--glass-hairline);
}
</style>
