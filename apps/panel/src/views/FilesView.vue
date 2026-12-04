<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ChevronRight,
  Download,
  Edit3,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError, download, upload } from '../api.ts'
import { bytes, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface ProjectFile {
  id: string
  project_id: string
  path: string
  mime: string
  size_bytes: number
  sha256: string
  created_at: string
  updated_at: string
}
interface Project {
  id: string
  name: string
}
interface ArtifactFile {
  path: string
  sha256: string
  size: number
}
interface ArtifactInfo {
  deploymentId: string | null
  status: string | null
  framework: string | null
  commitRef?: string | null
  files: ArtifactFile[]
}
interface TreeNode {
  name: string
  path: string
  children: Map<string, TreeNode>
  file?: ProjectFile
}

const route = useRoute()
const router = useRouter()
const ui = useUi()
const projectId = computed(() => String(route.params.projectId))

const project = ref<Project | null>(null)
const files = ref<ProjectFile[]>([])
const artifact = ref<ArtifactInfo | null>(null)
const loading = ref(true)
const error = ref('')
const query = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)

const expanded = ref<Set<string>>(new Set())
const openFile = ref<ProjectFile | null>(null)
const content = ref('')
const original = ref('')
const saving = ref(false)
const editorLoading = ref(false)
const editorError = ref('')
const gutter = ref<HTMLDivElement | null>(null)
const textarea = ref<HTMLTextAreaElement | null>(null)

const newOpen = ref(false)
const newPath = ref('')
const newContent = ref('')
const creating = ref(false)
const newError = ref('')

const renameOpen = ref(false)
const renameTarget = ref<ProjectFile | null>(null)
const renamePath = ref('')
const renaming = ref(false)
const renameError = ref('')

const dirty = computed(() => openFile.value !== null && content.value !== original.value)
const lineCount = computed(() => content.value.split('\n').length)
const language = computed(() => {
  const ext = (openFile.value?.path.split('.').pop() ?? '').toLowerCase()
  const map: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', json: 'JSON',
    vue: 'Vue', rs: 'Rust', go: 'Go', py: 'Python', php: 'PHP', rb: 'Ruby', java: 'Java',
    css: 'CSS', scss: 'SCSS', html: 'HTML', astro: 'Astro', md: 'Markdown', yml: 'YAML', yaml: 'YAML',
    toml: 'TOML', sh: 'Shell', sql: 'SQL', env: 'Env', txt: 'Text',
  }
  return map[ext] ?? 'Plain text'
})

function buildTree(list: ProjectFile[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map() }
  for (const file of list) {
    const parts = file.path.split('/')
    let node = root
    parts.forEach((part, index) => {
      const isLeaf = index === parts.length - 1
      const path = parts.slice(0, index + 1).join('/')
      if (!node.children.has(part)) {
        node.children.set(part, { name: part, path, children: new Map(), file: isLeaf ? file : undefined })
      }
      node = node.children.get(part)!
    })
  }
  return root
}
const tree = computed(() => buildTree(files.value))
const rootNodes = computed(() => [...tree.value.children.values()])
function arr(map: Map<string, TreeNode>): TreeNode[] {
  return [...map.values()]
}
const filteredArtifact = computed(() => {
  const term = query.value.trim().toLowerCase()
  const list = artifact.value?.files ?? []
  return term ? list.filter((file) => file.path.toLowerCase().includes(term)) : list
})

function isText(file: ProjectFile): boolean {
  return file.mime.startsWith('text/') || ['application/json', 'application/xml'].includes(file.mime) || file.size_bytes <= 1024 * 1024
}
function toggle(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const projectResult = await api<{ project: Project }>(`/api/v1/projects/${projectId.value}`)
    project.value = projectResult.project
    const result = await api<{ files: ProjectFile[] }>(`/api/v1/projects/${projectId.value}/files`)
    files.value = result.files
    artifact.value = await api<ArtifactInfo>(`/api/v1/projects/${projectId.value}/artifact-files`).catch(() => null)
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load files'
  } finally {
    loading.value = false
  }
}

async function open(file: ProjectFile): Promise<void> {
  openFile.value = file
  editorError.value = ''
  if (!isText(file)) {
    content.value = ''
    original.value = ''
    return
  }
  editorLoading.value = true
  try {
    const result = await api<{ content: string }>(`/api/v1/projects/${projectId.value}/files/${file.id}/text`)
    content.value = result.content
    original.value = result.content
    await nextTick()
    textarea.value?.focus()
  } catch (caught) {
    editorError.value = caught instanceof ApiError ? caught.message : 'Could not open file'
  } finally {
    editorLoading.value = false
  }
}

function closeEditor(): void {
  openFile.value = null
  content.value = ''
  original.value = ''
}

async function save(): Promise<void> {
  if (!openFile.value || !dirty.value) return
  saving.value = true
  try {
    const result = await api<{ file: ProjectFile }>(`/api/v1/projects/${projectId.value}/files/${openFile.value.id}/content`, {
      method: 'PUT',
      body: { content: content.value },
    })
    original.value = content.value
    const index = files.value.findIndex((file) => file.id === result.file.id)
    if (index >= 0) files.value[index] = result.file
    openFile.value = result.file
    ui.toast('Saved', 'ok')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Save failed', 'error')
  } finally {
    saving.value = false
  }
}

async function onKeydown(event: KeyboardEvent): Promise<void> {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save()
    return
  }
  if (event.key === 'Tab' && textarea.value) {
    event.preventDefault()
    const start = textarea.value.selectionStart
    const end = textarea.value.selectionEnd
    content.value = `${content.value.slice(0, start)}  ${content.value.slice(end)}`
    await nextTick()
    textarea.value.selectionStart = textarea.value.selectionEnd = start + 2
  }
}
function syncScroll(): void {
  if (gutter.value && textarea.value) gutter.value.scrollTop = textarea.value.scrollTop
}

async function createFile(): Promise<void> {
  if (!newPath.value.trim()) return
  creating.value = true
  newError.value = ''
  try {
    const result = await api<{ file: ProjectFile }>(`/api/v1/projects/${projectId.value}/files/new`, {
      method: 'POST',
      body: { path: newPath.value.trim(), content: newContent.value },
    })
    newOpen.value = false
    newPath.value = ''
    newContent.value = ''
    ui.toast('File created', 'ok')
    await load()
    await open(result.file)
  } catch (caught) {
    newError.value = caught instanceof ApiError ? caught.message : 'Could not create file'
  } finally {
    creating.value = false
  }
}

async function onUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const selected = [...(input.files ?? [])]
  if (!selected.length) return
  uploading.value = true
  let uploaded = 0
  for (const file of selected) {
    try {
      const form = new FormData()
      form.append('file', file, file.name)
      await upload(`/api/v1/projects/${projectId.value}/files`, form)
      uploaded += 1
    } catch (caught) {
      ui.toast(caught instanceof ApiError ? caught.message : `Failed to upload ${file.name}`, 'error')
      break
    }
  }
  uploading.value = false
  input.value = ''
  if (uploaded) {
    ui.toast(`${uploaded} file(s) uploaded`, 'ok')
    await load()
  }
}

async function remove(file: ProjectFile): Promise<void> {
  if (!window.confirm(`Delete ${file.path}? This cannot be undone.`)) return
  try {
    await api(`/api/v1/projects/${projectId.value}/files/${file.id}`, { method: 'DELETE' })
    if (openFile.value?.id === file.id) closeEditor()
    ui.toast('File deleted', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  }
}

function startRename(file: ProjectFile): void {
  renameTarget.value = file
  renamePath.value = file.path
  renameError.value = ''
  renameOpen.value = true
}
async function submitRename(): Promise<void> {
  if (!renameTarget.value) return
  renaming.value = true
  renameError.value = ''
  try {
    const result = await api<{ file: ProjectFile }>(`/api/v1/projects/${projectId.value}/files/${renameTarget.value.id}`, {
      method: 'PATCH',
      body: { path: renamePath.value },
    })
    if (openFile.value?.id === result.file.id) openFile.value = result.file
    renameOpen.value = false
    ui.toast('Renamed', 'ok')
    await load()
  } catch (caught) {
    renameError.value = caught instanceof ApiError ? caught.message : 'Rename failed'
  } finally {
    renaming.value = false
  }
}

async function doDownload(file: ProjectFile): Promise<void> {
  try {
    await download(`/api/v1/projects/${projectId.value}/files/${file.id}/content`, file.path.split('/').pop() ?? 'file')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Download failed', 'error')
  }
}
function downloadArtifact(file: ArtifactFile): void {
  void download(`/api/v1/projects/${projectId.value}/artifact-files/${file.path}`, file.path.split('/').pop() ?? 'file')
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>{{ project?.name ?? 'Project' }} · File Manager</h1>
        <p>Browse, edit and manage project files with a built-in editor. Imported Git files are read-only.</p>
      </div>
      <div class="page-head__actions">
        <label class="sr-only" for="fileInput">Upload files</label>
        <input ref="fileInput" id="fileInput" type="file" multiple style="display: none" @change="onUpload" />
        <MButton size="sm" variant="ghost" :loading="loading" @click="load"><RefreshCw :size="14" /> Refresh</MButton>
        <MButton size="sm" variant="secondary" :loading="uploading" @click="fileInput?.click()"><Upload :size="14" /> Upload</MButton>
        <MButton size="sm" @click="newOpen = true"><template #icon><FilePlus :size="14" /></template> New file</MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="fm">
      <aside class="fm__tree">
        <div class="fm__search">
          <Search :size="14" />
          <input v-model="query" placeholder="Filter" aria-label="Filter files" />
        </div>
        <div class="fm__scroll">
          <div v-if="loading" class="fm__hint">Loading…</div>
          <template v-else>
            <div v-for="node in rootNodes" :key="node.path">
              <button
                v-if="node.children.size"
                class="fm__row fm__folder"
                :class="{ open: expanded.has(node.path) }"
                @click="toggle(node.path)"
              >
                <ChevronRight :size="13" class="fm__caret" />
                <Folder v-if="!expanded.has(node.path)" :size="14" />
                <FolderOpen v-else :size="14" />
                <span class="fm__name">{{ node.name }}</span>
              </button>
              <button
                v-else
                class="fm__row fm__file"
                :class="{ active: openFile?.id === node.file?.id }"
                @click="node.file && open(node.file)"
              >
                <FileText :size="14" />
                <span class="fm__name">{{ node.name }}</span>
              </button>
              <div v-if="node.children.size && expanded.has(node.path)" class="fm__indent">
                <template v-for="child in arr(node.children)" :key="child.path">
                  <button
                    v-if="child.children.size"
                    class="fm__row fm__folder"
                    :class="{ open: expanded.has(child.path) }"
                    @click="toggle(child.path)"
                  >
                    <ChevronRight :size="13" class="fm__caret" />
                    <Folder v-if="!expanded.has(child.path)" :size="14" />
                    <FolderOpen v-else :size="14" />
                    <span class="fm__name">{{ child.name }}</span>
                  </button>
                  <button
                    v-else
                    class="fm__row fm__file"
                    :class="{ active: openFile?.id === child.file?.id }"
                    @click="child.file && open(child.file)"
                  >
                    <FileText :size="14" />
                    <span class="fm__name">{{ child.name }}</span>
                  </button>
                </template>
              </div>
            </div>
            <MEmpty v-if="!files.length" compact title="No files" description="Create or upload a file." />
          </template>
        </div>
        <div v-if="filteredArtifact.length" class="fm__imported">
          <div class="fm__imported-title">Imported (read-only)</div>
          <div class="fm__scroll">
            <div v-for="file in filteredArtifact" :key="file.sha256 + file.path" class="fm__row fm__file">
              <FileText :size="14" />
              <span class="fm__name">{{ file.path }}</span>
              <button class="fm__icon" title="Download" @click="downloadArtifact(file)"><Download :size="13" /></button>
            </div>
          </div>
        </div>
      </aside>

      <section class="fm__main">
        <div v-if="!openFile" class="fm__empty">
          <MEmpty title="Select a file" description="Choose a file from the tree to edit it here." />
        </div>
        <template v-else>
          <div class="fm__bar">
            <div class="fm__path">
              <FileText :size="14" />
              <span class="mono small">{{ openFile.path }}</span>
              <span v-if="dirty" class="chip gold">unsaved</span>
            </div>
            <div class="row" style="gap: 4px">
              <MButton size="sm" variant="ghost" @click="startRename(openFile)"><Edit3 :size="13" /></MButton>
              <MButton size="sm" variant="ghost" @click="doDownload(openFile)"><Download :size="13" /></MButton>
              <MButton size="sm" variant="ghost" @click="remove(openFile)"><Trash2 :size="13" /></MButton>
              <MButton size="sm" :loading="saving" :disabled="!dirty" @click="save"><Save :size="13" /> Save</MButton>
              <MButton size="sm" variant="ghost" @click="closeEditor"><X :size="14" /></MButton>
            </div>
          </div>

          <div v-if="editorLoading" class="fm__hint">Loading file…</div>
          <p v-else-if="editorError" class="alert alert--error">{{ editorError }}</p>

          <div v-else-if="isText(openFile)" class="fm__editor">
            <div ref="gutter" class="fm__gutter">{{ Array.from({ length: lineCount }, (_, i) => i + 1).join('\n') }}</div>
            <textarea
              ref="textarea"
              v-model="content"
              class="fm__textarea"
              spellcheck="false"
              wrap="off"
              @keydown="onKeydown"
              @scroll="syncScroll"
            ></textarea>
          </div>
          <div v-else class="fm__hint">Binary file — download to view. {{ bytes(openFile.size_bytes) }}</div>

          <div class="fm__status">
            <span>{{ language }}</span>
            <span>{{ lineCount }} lines</span>
            <span>{{ bytes(content.length) }}</span>
            <span class="grow"></span>
            <span class="tiny faint">updated {{ timeAgo(openFile.updated_at) }}</span>
          </div>
        </template>
      </section>
    </div>

    <MSheet :open="newOpen" title="New file" @close="newOpen = false">
      <div class="stack-sm">
        <MField label="Path" for-id="newpath" hint="Include folders, e.g. src/app.ts">
          <input id="newpath" v-model="newPath" class="input mono" placeholder="src/index.ts" @keyup.enter="createFile" />
        </MField>
        <MField label="Content (optional)" for-id="newcontent">
          <textarea id="newcontent" v-model="newContent" class="input mono" rows="8" placeholder="// start typing"></textarea>
        </MField>
        <p v-if="newError" class="alert alert--error">{{ newError }}</p>
        <div class="row" style="justify-content: flex-end; gap: 8px">
          <MButton variant="ghost" size="sm" @click="newOpen = false">Cancel</MButton>
          <MButton size="sm" :loading="creating" :disabled="!newPath.trim()" @click="createFile">Create</MButton>
        </div>
      </div>
    </MSheet>

    <MSheet :open="renameOpen" title="Rename file" @close="renameOpen = false">
      <div class="stack-sm">
        <MField label="New path" for-id="renamepath">
          <input id="renamepath" v-model="renamePath" class="input mono" @keyup.enter="submitRename" />
        </MField>
        <p v-if="renameError" class="alert alert--error">{{ renameError }}</p>
        <div class="row" style="justify-content: flex-end; gap: 8px">
          <MButton variant="ghost" size="sm" @click="renameOpen = false">Cancel</MButton>
          <MButton size="sm" :loading="renaming" @click="submitRename">Rename</MButton>
        </div>
      </div>
    </MSheet>
  </div>
</template>

<style scoped>
.fm {
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 12px;
  min-height: 560px;
}
@media (max-width: 900px) {
  .fm { grid-template-columns: 1fr; }
}
.fm__tree,
.fm__main {
  border-radius: var(--r-md);
  background: var(--glass-surface);
  border: 1px solid var(--glass-border);
  backdrop-filter: blur(18px) saturate(165%);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.fm__search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--glass-border);
  color: var(--ink-faint);
}
.fm__search input {
  border: none;
  background: transparent;
  outline: none;
  width: 100%;
  font-size: 13px;
}
.fm__scroll { overflow: auto; padding: 6px; flex: 1; }
.fm__row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  background: transparent;
  border-radius: var(--r-sm);
  cursor: pointer;
  text-align: left;
  font-size: 13px;
  color: var(--ink);
}
.fm__row:hover { background: rgba(11, 94, 215, 0.08); }
.fm__row.active { background: rgba(11, 94, 215, 0.14); color: var(--brand); }
.fm__caret { transition: transform 0.15s; }
.fm__folder.open .fm__caret { transform: rotate(90deg); }
.fm__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm__indent { padding-left: 14px; }
.fm__icon { margin-left: auto; border: none; background: transparent; cursor: pointer; color: var(--ink-faint); }
.fm__hint { padding: 16px; font-size: 13px; color: var(--ink-faint); }
.fm__imported { border-top: 1px solid var(--glass-border); }
.fm__imported-title { padding: 8px 12px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-faint); }
.fm__empty { display: grid; place-items: center; flex: 1; }
.fm__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--glass-border);
}
.fm__path { display: flex; align-items: center; gap: 6px; min-width: 0; }
.fm__editor { display: flex; flex: 1; overflow: hidden; min-height: 420px; }
.fm__gutter {
  padding: 12px 8px;
  text-align: right;
  font-family: 'JetBrains Mono', monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ink-faint);
  background: rgba(11, 94, 215, 0.04);
  overflow: hidden;
  user-select: none;
  white-space: pre;
}
.fm__textarea {
  flex: 1;
  border: none;
  outline: none;
  resize: none;
  padding: 12px;
  font-family: 'JetBrains Mono', monospace;
  font-size: 12.5px;
  line-height: 1.6;
  background: transparent;
  color: var(--ink);
  tab-size: 2;
}
.fm__status {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 12px;
  font-size: 11px;
  color: var(--ink-faint);
  border-top: 1px solid var(--glass-border);
}
.grow { flex: 1; }
</style>