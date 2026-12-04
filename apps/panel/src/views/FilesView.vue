<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Download, Edit3, Eye, Search, Trash2, Upload } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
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

const route = useRoute()
const router = useRouter()
const ui = useUi()
const projectId = computed(() => String(route.params.projectId))

const project = ref<Project | null>(null)
const files = ref<ProjectFile[]>([])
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
const artifact = ref<ArtifactInfo | null>(null)
const loading = ref(true)
const error = ref('')
const query = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const uploadError = ref('')

const previewOpen = ref(false)
const previewFile = ref<ProjectFile | null>(null)
const previewUrl = ref('')
const previewText = ref('')
const previewLoading = ref(false)

const renameOpen = ref(false)
const renameTarget = ref<ProjectFile | null>(null)
const renamePath = ref('')
const renaming = ref(false)
const renameError = ref('')

const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return files.value
  return files.value.filter((file) => file.path.toLowerCase().includes(term))
})

function doDownloadArtifact(file: ArtifactFile): void {
  void download(`/api/v1/projects/${projectId.value}/artifact-files/${file.path}`, file.path.split('/').pop() ?? 'file')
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

async function onUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const selected = [...(input.files ?? [])]
  if (!selected.length) return
  uploading.value = true
  uploadError.value = ''
  let uploaded = 0
  for (const file of selected) {
    try {
      const form = new FormData()
      form.append('file', file, file.name)
      await upload(`/api/v1/projects/${projectId.value}/files`, form)
      uploaded += 1
    } catch (caught) {
      uploadError.value = caught instanceof ApiError ? caught.message : `Failed to upload ${file.name}`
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
    await api(`/api/v1/projects/${projectId.value}/files/${renameTarget.value.id}`, {
      method: 'PATCH',
      body: { path: renamePath.value },
    })
    ui.toast('File renamed', 'ok')
    renameOpen.value = false
    await load()
  } catch (caught) {
    renameError.value = caught instanceof ApiError ? caught.message : 'Rename failed'
  } finally {
    renaming.value = false
  }
}

async function openPreview(file: ProjectFile): Promise<void> {
  previewFile.value = file
  previewText.value = ''
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewLoading.value = true
  previewOpen.value = true
  try {
    const response = await fetch(`/api/v1/projects/${projectId.value}/files/${file.id}/content`, { credentials: 'include' })
    if (!response.ok) throw new ApiError(response.status, 'preview_failed', 'Could not load file')
    const blob = await response.blob()
    if (file.size_bytes <= 1024 * 1024) {
      if (file.mime.startsWith('text/') || file.mime === 'application/json') {
        previewText.value = await blob.text()
      } else if (file.mime.startsWith('image/') || file.mime === 'application/pdf') {
        previewUrl.value = URL.createObjectURL(blob)
      }
    }
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Preview failed', 'error')
    previewOpen.value = false
  } finally {
    previewLoading.value = false
  }
}

function closePreview(): void {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewText.value = ''
  previewFile.value = null
  previewOpen.value = false
}

async function doDownload(file: ProjectFile): Promise<void> {
  try {
    await download(`/api/v1/projects/${projectId.value}/files/${file.id}/content`, file.path.split('/').pop() ?? 'file')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Download failed', 'error')
  }
}

function isPreviewable(file: ProjectFile): boolean {
  return (
    file.size_bytes <= 1024 * 1024 &&
    (file.mime.startsWith('text/') || file.mime === 'application/json' || file.mime.startsWith('image/') || file.mime === 'application/pdf')
  )
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>{{ project?.name ?? 'Project' }} · Files</h1>
        <p>Persistent file store for this project. Upload, preview, rename and delete assets.</p>
      </div>
      <div class="page-head__actions">
        <label class="sr-only" for="fileInput">Upload files</label>
        <input ref="fileInput" id="fileInput" type="file" multiple style="display: none" @change="onUpload" />
        <MButton size="sm" :loading="uploading" @click="fileInput?.click()">
          <template #icon><Upload :size="14" /></template>
          Upload
        </MButton>
        <MButton variant="secondary" size="sm" @click="router.push(`/projects/${projectId}`)">Back to project</MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-if="uploadError" class="alert alert--error">{{ uploadError }}</p>

    <MCard
      v-if="artifact && artifact.files.length"
      title="Imported files"
      :subtitle="`From ${artifact.framework ?? 'deployment'} · ${artifact.files.length} file(s)${artifact.commitRef ? ' · commit ' + artifact.commitRef.slice(0, 8) : ''}`"
      flush
    >
      <div class="table-wrap">
        <table class="lg">
          <thead><tr><th>Path</th><th>Size</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            <tr v-for="file in artifact.files" :key="file.sha256 + file.path">
              <td data-label="Path"><span class="mono small">{{ file.path }}</span></td>
              <td data-label="Size"><span class="tiny">{{ bytes(file.size) }}</span></td>
              <td data-label="">
                <div class="row" style="justify-content: flex-end">
                  <MButton size="sm" variant="ghost" @click="doDownloadArtifact(file)"><Download :size="13" /></MButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MCard flush>
      <div class="toolbar">
        <div class="toolbar__search">
          <Search :size="15" />
          <input v-model="query" placeholder="Filter files by path" aria-label="Search files" />
        </div>
      </div>

      <div v-if="loading" class="stack-sm" style="padding: 18px">
        <div class="skeleton" style="height: 44px" />
        <div class="skeleton" style="height: 44px" />
      </div>

      <MEmpty
        v-else-if="!filtered.length"
        :title="files.length ? 'No file matches that filter' : 'No files yet'"
        :description="files.length ? 'Try another search.' : 'Upload your first asset or config file.'"
      >
        <template #action>
          <MButton v-if="!files.length" size="sm" @click="fileInput?.click()">Upload file</MButton>
        </template>
      </MEmpty>

      <div v-else class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th>Path</th>
              <th>Type</th>
              <th>Size</th>
              <th>Updated</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="file in filtered" :key="file.id">
              <td data-label="Path">
                <div class="mono small strong">{{ file.path }}</div>
              </td>
              <td data-label="Type"><span class="chip neutral">{{ file.mime }}</span></td>
              <td data-label="Size"><span class="tiny">{{ bytes(file.size_bytes) }}</span></td>
              <td data-label="Updated"><span class="tiny faint">{{ timeAgo(file.updated_at) }}</span></td>
              <td data-label="">
                <div class="row" style="gap: 4px; justify-content: flex-end">
                  <MButton v-if="isPreviewable(file)" size="sm" variant="ghost" @click="openPreview(file)">
                    <Eye :size="13" />
                  </MButton>
                  <MButton size="sm" variant="ghost" @click="doDownload(file)">
                    <Download :size="13" />
                  </MButton>
                  <MButton size="sm" variant="ghost" @click="startRename(file)">
                    <Edit3 :size="13" />
                  </MButton>
                  <MButton size="sm" variant="ghost" @click="remove(file)">
                    <Trash2 :size="13" />
                  </MButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MSheet :open="previewOpen" :title="previewFile?.path ?? 'Preview'" size="lg" @close="closePreview">
      <div v-if="previewLoading" class="stack-sm">
        <div class="skeleton" style="height: 200px" />
      </div>
      <div v-else-if="previewFile?.mime?.startsWith('image/')" class="stack-sm">
        <img v-if="previewUrl" :src="previewUrl" :alt="previewFile?.path" style="max-width: 100%; border-radius: var(--r-md)" />
      </div>
      <div v-else-if="previewFile?.mime === 'application/pdf'" class="stack-sm">
        <iframe v-if="previewUrl" :src="previewUrl" style="width: 100%; height: 70vh; border: 0; border-radius: var(--r-md)" />
      </div>
      <pre v-else-if="previewText" class="mono-block" style="max-height: 70vh; overflow: auto">{{ previewText }}</pre>
      <div v-else class="muted small">No inline preview available. Use Download.</div>
      <template #footer>
        <MButton variant="secondary" @click="closePreview">Close</MButton>
        <MButton v-if="previewFile" @click="doDownload(previewFile)">Download</MButton>
      </template>
    </MSheet>

    <MSheet :open="renameOpen" title="Rename file" @close="renameOpen = false">
      <div class="stack-sm">
        <MField label="New path">
          <input v-model="renamePath" class="input mono" />
        </MField>
        <p v-if="renameError" class="alert alert--error">{{ renameError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="renameOpen = false">Cancel</MButton>
        <MButton :loading="renaming" @click="submitRename">Rename</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 14px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}

.toolbar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
  color: var(--ink-faint);
  min-width: 240px;
  flex: 1 1 240px;
  max-width: 380px;
}

.toolbar__search input {
  border: 0;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--ink);
  width: 100%;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
