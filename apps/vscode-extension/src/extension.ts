import * as vscode from 'vscode'
import { MaleoApi, MaleoApiError } from './api'
import { collectDeploymentFiles, formatBytes } from './deploy'
import { ProjectsProvider, type DeploymentNode, type ProjectNode } from './projects'
import type { Deployment, Project } from './types'

const TOKEN_KEY = 'maleo.apiToken'
const EMAIL_KEY = 'maleo.userEmail'

let output: vscode.OutputChannel
let provider: ProjectsProvider
let statusBar: vscode.StatusBarItem
let apiBase = 'http://localhost:8787'

function apiBaseUrl(): string {
  return vscode.workspace.getConfiguration('maleo').get<string>('apiUrl', 'http://localhost:8787')
}

function panelUrl(): string {
  return vscode.workspace.getConfiguration('maleo').get<string>('panelUrl', 'http://localhost:3000/app')
}

function log(line: string): void {
  const stamp = new Date().toISOString().slice(11, 19)
  output.appendLine(`[${stamp}] ${line}`)
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('MaleoCloud')
  context.subscriptions.push(output)

  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50)
  statusBar.command = 'maleo.login'
  context.subscriptions.push(statusBar)

  apiBase = apiBaseUrl()

  const api = async (): Promise<MaleoApi> => {
    apiBase = apiBaseUrl()
    const token = await context.secrets.get(TOKEN_KEY)
    return new MaleoApi(apiBase, token ?? null)
  }

  provider = new ProjectsProvider(
    async () => (await api()).projects(),
    async (projectId) => (await api()).deployments(projectId),
    (error) => {
      if (error instanceof MaleoApiError && error.status === 401) {
        void context.secrets.delete(TOKEN_KEY)
        updateStatusBar(null)
        return true
      }
      return false
    },
  )

  const tree = vscode.window.createTreeView('maleocloud.projects', {
    treeDataProvider: provider,
    showCollapseAll: true,
  })
  context.subscriptions.push(tree)

  async function updateStatusBar(email: string | null): Promise<void> {
    if (email) {
      statusBar.text = `$(cloud) ${email}`
      statusBar.tooltip = `MaleoCloud · ${apiBase}\nClick to sign in again`
      statusBar.command = 'maleo.refresh'
    } else {
      statusBar.text = '$(account) MaleoCloud: sign in'
      statusBar.tooltip = `Not signed in to ${apiBase}`
      statusBar.command = 'maleo.login'
    }
    statusBar.show()
  }

  /* ---------------------------------------------------------------------- */
  /* Device-flow sign-in                                                    */
  /* ---------------------------------------------------------------------- */

  async function signIn(): Promise<void> {
    apiBase = apiBaseUrl()
    const client = new MaleoApi(apiBase, null)
    let code
    try {
      code = await client.requestDeviceCode('vscode-extension')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const open = await vscode.window.showErrorMessage(`MaleoCloud sign-in failed: ${message}`, 'Open settings')
      if (open) await vscode.commands.executeCommand('workbench.action.openSettings', 'maleo.apiUrl')
      return
    }

    await vscode.env.clipboard.writeText(code.userCode)
    log(`device code ${code.userCode} issued, polling every ${code.interval}s`)

    const approve = await vscode.window.showInformationMessage(
      `Your MaleoCloud code ${code.userCode} is copied to the clipboard. Approve it in the panel at ${code.verificationUri}.`,
      { modal: true },
      'Open approval page',
    )
    if (approve) {
      await vscode.env.openExternal(vscode.Uri.parse(code.verificationUri))
    }

    const token = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'MaleoCloud: waiting for device approval',
        cancellable: true,
      },
      async (progress, cancellation) => {
        progress.report({ message: `Code ${code.userCode} · expires in ${Math.round(code.expiresIn / 60)} min` })
        const deadline = Date.now() + code.expiresIn * 1000
        while (Date.now() < deadline) {
          if (cancellation.isCancellationRequested) return null
          await new Promise((resolve) => setTimeout(resolve, code.interval * 1000))
          if (cancellation.isCancellationRequested) return null
          try {
            const result = await client.pollDeviceToken(code.deviceCode)
            if (result.status === 'approved') {
              await context.secrets.store(TOKEN_KEY, result.token)
              await context.globalState.update(EMAIL_KEY, result.user.email)
              await updateStatusBar(result.user.email)
              log(`signed in as ${result.user.email}`)
              return result.token
            }
          } catch (error) {
            if (error instanceof MaleoApiError && (error.status === 410 || error.code === 'device_code_expired')) {
              throw new Error('The device code expired before it was approved.')
            }
            if (error instanceof MaleoApiError && error.status === 404) {
              throw new Error('The control plane rejected the device code.')
            }
            log(`poll failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        return null
      },
    )

    if (!token) {
      vscode.window.showWarningMessage('MaleoCloud sign-in was cancelled or timed out. Run "MaleoCloud: Sign in" to retry.')
      return
    }
    await provider.refresh()
    vscode.window.showInformationMessage('Signed in to MaleoCloud.')
  }

  /* ---------------------------------------------------------------------- */
  /* Deploy                                                                 */
  /* ---------------------------------------------------------------------- */

  async function pickProject(): Promise<Project | undefined> {
    const projects = await (await api()).projects()
    if (!projects.length) {
      vscode.window.showWarningMessage('No projects in this organization yet. Create one in the MaleoCloud panel.')
      return undefined
    }
    const picked = await vscode.window.showQuickPick(
      projects.map((project) => ({
        label: project.name,
        description: `${project.framework} · ${project.primaryHostname ?? project.slug}`,
        project,
      })),
      { title: 'MaleoCloud: choose a project', matchOnDescription: true },
    )
    return picked?.project
  }

  async function pickFolder(): Promise<vscode.Uri | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? []
    if (folders.length === 1) return folders[0]!.uri
    if (!folders.length) {
      vscode.window.showWarningMessage('Open the folder you want to deploy first.')
      return undefined
    }
    const picked = await vscode.window.showQuickPick(
      folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, uri: folder.uri })),
      { title: 'MaleoCloud: choose the folder to deploy' },
    )
    return picked?.uri
  }

  async function runDeploy(environment: 'preview' | 'production', project?: Project): Promise<void> {
    const target = project ?? (await pickProject())
    if (!target) return
    const folder = await pickFolder()
    if (!folder) return

    let collected
    try {
      collected = await collectDeploymentFiles(folder)
    } catch (error) {
      vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error))
      return
    }

    if (collected.skipped.length) {
      log(`${collected.skipped.length} file(s) skipped:`)
      for (const entry of collected.skipped.slice(0, 20)) log(`  - ${entry.path} (${entry.reason})`)
    }

    output.show(true)
    log(`deploying ${target.name} → ${environment}: ${collected.files.length} files, ${formatBytes(collected.totalBytes)}`)

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `MaleoCloud: deploying ${target.name}`, cancellable: true },
      async (progress, cancellation) => {
        progress.report({ message: `uploading ${collected.files.length} files` })
        let deployment: Deployment
        try {
          const result = await (await api()).deploy(target.id, {
            environment,
            message: `Deploy from VS Code (${vscode.workspace.asRelativePath(folder)})`,
            files: collected.files,
          })
          deployment = result.deployment
          log(`deployment ${deployment.id} accepted (${deployment.status})`)
          if (result.previewPath) log(`preview path ${result.previewPath}`)
        } catch (error) {
          const message = error instanceof MaleoApiError ? error.message : String(error)
          log(`deploy failed: ${message}`)
          vscode.window.showErrorMessage(`MaleoCloud deploy failed: ${message}`)
          return
        }

        const controller = new AbortController()
        cancellation.onCancellationRequested(() => controller.abort())
        progress.report({ message: 'streaming build log' })

        try {
          const streamed = await (await api()).streamLogs(
            deployment.id,
            (line) => {
              log(`  ${line}`)
              progress.report({ message: line.slice(0, 80) })
            },
            controller.signal,
          )
          const finalStatus = streamed.status ?? deployment.status
          log(`deployment ${deployment.id} finished: ${finalStatus}`)
          if (finalStatus === 'ready') {
            const url =
              environment === 'production'
                ? `https://${target.primaryHostname ?? `${target.slug}.maleo.app`}`
                : `${apiBaseUrl().replace(/\/+$/, '')}/preview/${deployment.id}/`
            const action = await vscode.window.showInformationMessage(
              `${target.name} deployed to ${environment}.`,
              'Open',
              'Show logs',
            )
            if (action === 'Open') await vscode.env.openExternal(vscode.Uri.parse(url))
            if (action === 'Show logs') output.show()
          } else {
            vscode.window.showErrorMessage(`MaleoCloud: deployment ${finalStatus}. See the MaleoCloud output channel.`)
          }
        } catch (error) {
          if ((error as { name?: string }).name === 'AbortError') {
            log('log stream cancelled by user; the deployment continues on the server')
            return
          }
          const message = error instanceof Error ? error.message : String(error)
          log(`log stream failed: ${message}`)
          vscode.window.showWarningMessage(`Build log stream stopped (${message}). The deployment continues on the server.`)
        }

        await provider.refresh()
      },
    )
  }

  async function streamLogs(project?: Project, deployment?: Deployment): Promise<void> {
    let targetProject = project
    let targetDeployment = deployment

    if (!targetProject) targetProject = await pickProject()
    if (!targetProject) return

    if (!targetDeployment) {
      const deployments = await (await api()).deployments(targetProject.id)
      if (!deployments.length) {
        vscode.window.showInformationMessage(`${targetProject.name} has no deployments yet.`)
        return
      }
      const picked = await vscode.window.showQuickPick(
        deployments.map((row) => ({
          label: `${row.environment} · ${row.status}`,
          description: `${row.id.slice(-6)} · ${new Date(row.created_at).toISOString().slice(0, 16).replace('T', ' ')}`,
          deployment: row,
        })),
        { title: `MaleoCloud: logs for ${targetProject.name}` },
      )
      if (!picked) return
      targetDeployment = picked.deployment
    }

    output.show(true)
    log(`--- log stream ${targetDeployment.id} (${targetDeployment.status}) ---`)
    try {
      await (await api()).streamLogs(targetDeployment.id, (line) => log(line), new AbortController().signal)
      log('--- log stream ended ---')
    } catch (error) {
      log(`log stream failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function rollback(project?: Project, deployment?: Deployment): Promise<void> {
    const targetProject = project ?? (await pickProject())
    if (!targetProject) return
    const deployments = await (await api()).deployments(targetProject.id)
    const ready = deployments.filter((row) => row.status === 'ready' && row.id !== deployment?.id)
    if (!ready.length) {
      vscode.window.showInformationMessage(`No ready deployment to roll ${targetProject.name} back to.`)
      return
    }
    const picked = await vscode.window.showQuickPick(
      ready.map((row) => ({
        label: `${row.environment} · ${row.framework}`,
        description: `${row.id.slice(-6)} · ${new Date(row.created_at).toISOString().slice(0, 16).replace('T', ' ')}`,
        deployment: row,
      })),
      { title: `MaleoCloud: roll ${targetProject.name} back to` },
    )
    if (!picked) return

    try {
      await (await api()).rollback(targetProject.id, picked.deployment.id)
      log(`rollback: ${targetProject.name} → ${picked.deployment.id}`)
      vscode.window.showInformationMessage(`${targetProject.name} rolled back to ${picked.deployment.id.slice(-6)}.`)
      await provider.refresh()
    } catch (error) {
      vscode.window.showErrorMessage(
        `Rollback failed: ${error instanceof MaleoApiError ? error.message : String(error)}`,
      )
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Command registration                                                   */
  /* ---------------------------------------------------------------------- */

  const register = <A extends unknown[]>(command: string, handler: (...args: A) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async (...args: unknown[]) => {
        try {
          await handler(...(args as A))
        } catch (error) {
          const message = error instanceof MaleoApiError && error.status === 401
            ? 'Not signed in — run "MaleoCloud: Sign in".'
            : error instanceof Error
              ? error.message
              : String(error)
          log(`command ${command} failed: ${message}`)
          vscode.window.showErrorMessage(`MaleoCloud: ${message}`)
        }
      }),
    )
  }

  register('maleo.login', async () => signIn())

  register('maleo.logout', async () => {
    await context.secrets.delete(TOKEN_KEY)
    await context.globalState.update(EMAIL_KEY, undefined)
    provider.setSignedOut()
    await updateStatusBar(null)
    vscode.window.showInformationMessage('Signed out of MaleoCloud.')
  })

  register('maleo.refresh', async () => {
    const token = await context.secrets.get(TOKEN_KEY)
    if (!token) {
      provider.setSignedOut()
      return
    }
    await provider.refresh()
  })

  register('maleo.deployPreview', async (node?: ProjectNode) => runDeploy('preview', node?.project))
  register('maleo.deployProduction', async (node?: ProjectNode) => runDeploy('production', node?.project))
  register('maleo.streamLogs', async (...args: unknown[]) => {
    const [node] = args as [ProjectNode | DeploymentNode | undefined]
    if (node?.kind === 'deployment') return streamLogs(node.project, node.deployment)
    return streamLogs(node?.project, undefined)
  })
  register('maleo.rollback', async (...args: unknown[]) => {
    const [node] = args as [ProjectNode | DeploymentNode | undefined]
    if (node?.kind === 'deployment') return rollback(node.project, node.deployment)
    return rollback(node?.project, undefined)
  })

  register('maleo.openProject', async (node?: ProjectNode) => {
    const project = node?.project ?? (await pickProject())
    if (!project) return
    const base = panelUrl().replace(/\/+$/, '')
    await vscode.env.openExternal(vscode.Uri.parse(`${base}/projects/${project.id}`))
  })

  register('maleo.showOutput', async () => output.show())

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('maleo.apiUrl')) {
        apiBase = apiBaseUrl()
        log(`API base URL changed to ${apiBase}`)
        provider.setSignedOut(`API base URL changed to ${apiBase} — sign in again`)
        void updateStatusBar(null)
      }
    }),
  )

  void (async () => {
    const token = await context.secrets.get(TOKEN_KEY)
    const email = context.globalState.get<string>(EMAIL_KEY) ?? null
    if (token) {
      await updateStatusBar(email)
      await provider.refresh()
      if (!provider.projectCount) tree.message = 'No projects yet — create one in the MaleoCloud panel.'
    } else {
      await updateStatusBar(null)
      provider.setSignedOut()
    }
    log(`MaleoCloud extension ready · API ${apiBase}`)
  })()
}

export function deactivate(): void {
  /* Nothing to dispose: every disposable is registered on the context. */
}
