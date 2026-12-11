import { ipcMain, type WebContents } from 'electron'
import {
  GITHUB_PROJECT_BACKLOG_CHANGED,
  GITHUB_PROJECT_BACKLOG_PLUGIN,
  GITHUB_PROJECT_BACKLOG_REQUEST,
  projectBacklogChangeSchema,
  projectBacklogRequestSchema,
  projectBacklogWorkerReplySchema,
  type GitHubProjectBacklogReply
} from '../../../shared/github/projects/project-backlog-contract'
import type { PluginPanelCaller } from '../../../shared/plugins/workers/plugin-panel-bridge-protocol'
import type { PluginService } from '../../plugins/plugin-service'

export function registerGitHubProjectBacklogHandlers(service: PluginService): void {
  const watches = new WeakMap<WebContents, Promise<void>>()

  function watch(sender: WebContents, caller: PluginPanelCaller): Promise<void> {
    const existing = watches.get(sender)
    if (existing) {
      return existing
    }
    const pending = service.panelBridge
      .open(caller, GITHUB_PROJECT_BACKLOG_PLUGIN, (push) => {
        if (
          push.kind !== 'message' ||
          push.event !== 'hierarchy.backlogChanged' ||
          sender.isDestroyed() ||
          !service.findApprovedPlugin(GITHUB_PROJECT_BACKLOG_PLUGIN)
        ) {
          return
        }
        const change = projectBacklogChangeSchema.safeParse(push.payload)
        if (change.success) {
          sender.send(GITHUB_PROJECT_BACKLOG_CHANGED, change.data)
        }
      })
      .then((stop) => {
        if (sender.isDestroyed()) {
          stop()
        } else {
          sender.once('destroyed', stop)
        }
      })
      .catch((error: unknown) => {
        watches.delete(sender)
        throw error
      })
    watches.set(sender, pending)
    return pending
  }

  ipcMain.handle(
    GITHUB_PROJECT_BACKLOG_REQUEST,
    async (event, raw: unknown): Promise<GitHubProjectBacklogReply> => {
      const request = projectBacklogRequestSchema.safeParse(raw)
      if (!request.success || !event.senderFrame || event.senderFrame.parent !== null) {
        return { kind: 'unavailable', reason: 'request' }
      }
      if (process.platform !== 'linux' && process.platform !== 'darwin') {
        return { kind: 'unavailable', reason: 'platform' }
      }
      await service.whenReady()
      if (!service.findApprovedPlugin(GITHUB_PROJECT_BACKLOG_PLUGIN)) {
        return { kind: 'unavailable', reason: 'plugin' }
      }
      const caller: PluginPanelCaller = {
        id: `github-project-backlog:${event.sender.id}`,
        surface: 'panel',
        contributionId: 'hierarchy'
      }
      try {
        const { runGraphql } = await import('../../github/project-view/project-graphql')
        const viewer = await runGraphql<{ viewer?: { id?: string } }>(
          'query ProjectBacklogViewer { viewer { id } }',
          {},
          { host: 'github.com' }
        )
        if (!viewer.ok) {
          return {
            kind: 'unavailable',
            reason: viewer.error.type === 'auth_required' ? 'authentication' : 'request',
            message: viewer.error.message
          }
        }
        if (!viewer.data.viewer?.id) {
          return { kind: 'unavailable', reason: 'authentication' }
        }
        await watch(event.sender, caller)
        const value = await service.panelBridge.request({
          pluginKey: GITHUB_PROJECT_BACKLOG_PLUGIN,
          caller,
          name: 'hierarchy.backlog.v1',
          input: { ...request.data, viewerId: viewer.data.viewer.id },
          signal: new AbortController().signal
        })
        const result = projectBacklogWorkerReplySchema.safeParse(value)
        return result.success ? result.data : { kind: 'unavailable', reason: 'plugin' }
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error.code === 'unknown_method' || error.code === 'unavailable')
        ) {
          return { kind: 'unavailable', reason: 'plugin' }
        }
        return {
          kind: 'unavailable',
          reason: 'request',
          ...(error instanceof Error ? { message: error.message.slice(0, 500) } : {})
        }
      }
    }
  )
}
