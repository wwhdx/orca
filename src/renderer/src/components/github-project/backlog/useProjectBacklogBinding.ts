import { useCallback, useEffect } from 'react'
import { useAppStore } from '@/store'
import { githubProjectIdentityKey } from '../../../../../shared/github/projects/project-identity'
import type { GitHubProjectTable } from '../../../../../shared/github/projects/project-types'

export function useProjectBacklogBinding(table: GitHubProjectTable | null, sourceScope: string) {
  const projectScope = table ? `${sourceScope}:${githubProjectIdentityKey(table.project)}` : null
  const configured = useAppStore((state) =>
    projectScope ? state.settings?.githubProjects?.backlogViewByProject?.[projectScope] : undefined
  )
  const preset =
    sourceScope === 'local' &&
    table &&
    table.project.id === import.meta.env.VITE_ORCA_BACKLOG_PROJECT_ID
      ? String(import.meta.env.VITE_ORCA_BACKLOG_VIEW_ID ?? '')
      : undefined
  const viewId = table?.selectedView.layout === 'TABLE_LAYOUT' ? table.selectedView.id : null
  const backlogViewId = configured ?? preset
  const isBacklog = !!viewId && viewId === backlogViewId
  const bindBacklogView = useCallback(async () => {
    if (!projectScope || !viewId) {
      return
    }
    const app = useAppStore.getState()
    const previous = app.settings?.githubProjects
    if (previous) {
      await app.updateSettings({
        githubProjects: {
          ...previous,
          backlogViewByProject: { ...previous.backlogViewByProject, [projectScope]: viewId }
        }
      })
    }
  }, [projectScope, viewId])
  useEffect(() => {
    if (isBacklog && !configured) {
      void bindBacklogView()
    }
  }, [bindBacklogView, configured, isBacklog])

  return { isBacklog, canBindBacklog: !!viewId && !backlogViewId, bindBacklogView }
}
