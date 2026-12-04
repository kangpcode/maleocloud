import * as vscode from 'vscode'
import type { Deployment, Project } from './types.ts'

export type TreeNode = ProjectNode | DeploymentNode | SignInNode

export interface ProjectNode {
  kind: 'project'
  project: Project
}

export interface DeploymentNode {
  kind: 'deployment'
  project: Project
  deployment: Deployment
}

export interface SignInNode {
  kind: 'signIn'
}

const STATUS_ICONS: Record<string, string> = {
  ready: 'pass-filled',
  building: 'sync~spin',
  queued: 'clock',
  failed: 'error',
  cancelled: 'circle-slash',
  active: 'circle-filled',
  suspended: 'warning',
}

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export class ProjectsProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly changed = new vscode.EventEmitter<TreeNode | undefined>()
  readonly onDidChangeTreeData = this.changed.event

  private projects: Project[] = []
  private deployments = new Map<string, Deployment[]>()
  private signedIn = false
  private loading = false
  private error: string | null = null

  constructor(
    private readonly listProjects: () => Promise<Project[]>,
    private readonly listDeployments: (projectId: string) => Promise<Deployment[]>,
    private readonly onAuthError: (error: unknown) => boolean,
  ) {}

  get projectCount(): number {
    return this.projects.length
  }

  setSignedOut(error?: string): void {
    this.signedIn = false
    this.projects = []
    this.deployments.clear()
    this.error = error ?? null
    this.changed.fire(undefined)
  }

  async refresh(): Promise<void> {
    this.loading = true
    this.changed.fire(undefined)
    try {
      this.projects = await this.listProjects()
      this.signedIn = true
      this.error = null
      this.deployments.clear()
    } catch (error) {
      if (this.onAuthError(error)) {
        this.setSignedOut()
      } else {
        this.error = error instanceof Error ? error.message : String(error)
      }
    } finally {
      this.loading = false
      this.changed.fire(undefined)
    }
  }

  async loadDeployments(project: Project): Promise<void> {
    try {
      this.deployments.set(project.id, await this.listDeployments(project.id))
    } catch (error) {
      if (this.onAuthError(error)) {
        this.setSignedOut()
        return
      }
      this.deployments.set(project.id, [])
    }
    this.changed.fire(undefined)
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === 'signIn') {
      const item = new vscode.TreeItem('Sign in to MaleoCloud', vscode.TreeItemCollapsibleState.None)
      item.iconPath = new vscode.ThemeIcon('account')
      item.command = { command: 'maleo.login', title: 'Sign in' }
      item.contextValue = 'signIn'
      return item
    }

    if (node.kind === 'project') {
      const item = new vscode.TreeItem(
        node.project.name,
        vscode.TreeItemCollapsibleState.Collapsed,
      )
      const latest = node.project.latestDeployment
      item.description = [node.project.framework, latest ? `${latest.status} · ${relativeTime(latest.created_at)}` : 'no deployments']
        .filter(Boolean)
        .join(' · ')
      item.tooltip = new vscode.MarkdownString(
        [
          `**${node.project.name}**`,
          '',
          `- slug: \`${node.project.slug}\``,
          `- framework: \`${node.project.framework}\``,
          `- route: \`${node.project.primaryHostname ?? 'none'}\``,
          latest ? `- latest: \`${latest.id}\` (${latest.status})` : '- latest: none',
        ].join('\n'),
      )
      item.iconPath = new vscode.ThemeIcon(STATUS_ICONS[node.project.status] ?? 'cloud')
      item.contextValue = 'project'
      return item
    }

    const deployment = node.deployment
    const item = new vscode.TreeItem(
      `${deployment.environment} · ${deployment.status}`,
      vscode.TreeItemCollapsibleState.None,
    )
    item.description = `${relativeTime(deployment.created_at)} · ${deployment.id.slice(-6)}`
    item.tooltip = new vscode.MarkdownString(
      [
        `**${deployment.id}**`,
        '',
        `- status: \`${deployment.status}\``,
        `- environment: \`${deployment.environment}\``,
        `- framework: \`${deployment.framework}\``,
        `- files: ${deployment.file_count}`,
        deployment.commit_message ? `- message: ${deployment.commit_message}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    item.iconPath = new vscode.ThemeIcon(STATUS_ICONS[deployment.status] ?? 'cloud')
    item.contextValue = 'deployment'
    item.command = {
      command: 'maleo.streamLogs',
      title: 'Follow build logs',
      arguments: [node.project, deployment],
    }
    return item
  }

  async getChildren(node?: TreeNode): Promise<TreeNode[]> {
    if (!node) {
      if (this.loading && !this.projects.length) return []
      if (!this.signedIn) return [{ kind: 'signIn' }]
      if (this.projects.length) return this.projects.map((project) => ({ kind: 'project', project }))
      return []
    }

    if (node.kind === 'project') {
      if (!this.deployments.has(node.project.id)) {
        await this.loadDeployments(node.project)
      }
      const deployments = (this.deployments.get(node.project.id) ?? []).slice(0, 10)
      return deployments.map((deployment) => ({ kind: 'deployment', project: node.project, deployment }))
    }
    return []
  }

  getErrorMessage(): string | null {
    return this.error
  }
}
