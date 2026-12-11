import React, { useCallback, useMemo } from 'react'
import GitHubItemDialog from '@/components/github-item-dialog/open-dialog/github-item-dialog'
import { launchWorkItemDirect } from '@/lib/workspace/creation/work-item/launch-work-item-direct'
import { useAppStore } from '@/store'
import { projectViewCacheKeyTarget } from '@/store/github/cache/cache-identity'
import { useTranslate } from '@/i18n/use-translate'
import ProjectViewList from './table/ProjectViewList'
import ProjectBoard from './board/ProjectBoard'
import ProjectRoadmap from './roadmap/ProjectRoadmap'
import ProjectItemSlugDialog from './slug-dialog/ProjectItemSlugDialog'
import { ProjectMissingRepoDialog } from './row-actions/ProjectMissingRepoDialog'
import { ProjectViewToolbar } from './view/ProjectViewToolbar'
import {
  ProjectTableSkeleton,
  ProjectViewErrorState,
  ProjectViewTabStrip
} from './view/ProjectViewStates'
import { useProjectRowActions } from './row-actions/useProjectRowActions'
import { refreshProjectView, useProjectViewTable } from './view/useProjectViewTable'
import type {
  GitHubProjectFieldMutationValue,
  GitHubProjectRow
} from '../../../../shared/github/projects/project-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { taskSourceRuntimeTarget } from '@/lib/work-items/task-source-runtime-target'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { Button } from '@/components/ui/button'
import { ProjectBacklogControls } from './backlog/ProjectBacklogControls'
import { invalidateProjectRelationships, useProjectBacklog } from './backlog/useProjectBacklog'
import { useProjectBacklogBinding } from './backlog/useProjectBacklogBinding'
import type {
  GitHubProjectBacklogChange,
  GitHubProjectBacklogGroup
} from '../../../../shared/github/projects/project-backlog-contract'
import { githubProjectHost } from '../../../../shared/github/projects/project-identity'

const EMPTY_GROUPS: readonly GitHubProjectBacklogGroup[] = []

type Props = {
  selectedRepoIds: ReadonlySet<string>
  /** Row-less source host (shared with Linear and Jira): the board, picker and unmatched rows read from it. */
  sourceHostId: ExecutionHostId
}

export default function ProjectViewWrapper({
  selectedRepoIds,
  sourceHostId
}: Props): React.JSX.Element {
  const t = useTranslate()
  const sourceTarget = useMemo(
    () => taskSourceRuntimeTarget({ hostId: sourceHostId }),
    [sourceHostId]
  )
  const tableState = useProjectViewTable(selectedRepoIds, sourceTarget)
  const { table, currentCacheKey, activeProject, viewId, doFetch, currentAppliedOverride } =
    tableState
  const { isBacklog, canBindBacklog, bindBacklogView } = useProjectBacklogBinding(
    table,
    tableState.sourceScope
  )
  const projectId = table?.project.id
  const canOrganize =
    sourceTarget.kind === 'local' && githubProjectHost(table?.project.host) === 'github.com'
  const backlogProjectId = isBacklog && canOrganize ? (projectId ?? null) : null
  const onBacklogChange = useCallback(
    (change: GitHubProjectBacklogChange) => {
      const active = sourceTarget.kind === 'local' && !!projectId && projectId === change.projectId
      if (invalidateProjectRelationships(change, active ? currentCacheKey : null) && active) {
        refreshProjectView({ activeProject, viewId, doFetch, currentAppliedOverride })
      }
    },
    [
      activeProject,
      currentAppliedOverride,
      currentCacheKey,
      doFetch,
      projectId,
      sourceTarget.kind,
      viewId
    ]
  )
  const backlog = useProjectBacklog(backlogProjectId, onBacklogChange)
  const groups = backlog.reply?.kind === 'state' ? backlog.reply.state.groups : EMPTY_GROUPS
  const rowActions = useProjectRowActions({
    table: tableState.table,
    currentCacheKey: tableState.currentCacheKey,
    selectedRepoIds
  })
  const addRepo = useAppStore((state) => state.addRepo)
  const slugOrigin = rowActions.missingDialogs.slugDialog?.origin ?? null
  const slugCacheKey = slugOrigin?.cacheKey ?? null
  // Why: an open dialog keeps writing to the host its row was loaded from, even if the board's source moves.
  const slugSourceTarget = useMemo(
    () => (slugCacheKey ? projectViewCacheKeyTarget(slugCacheKey) : null),
    [slugCacheKey]
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ProjectViewToolbar
        tableState={tableState}
        backlogControls={
          isBacklog ? (
            <ProjectBacklogControls
              key={tableState.currentProjectViewKey}
              projectId={backlogProjectId}
              {...backlog}
            />
          ) : canBindBacklog ? (
            <Button variant="outline" size="sm" onClick={() => void bindBacklogView()}>
              {t('githubProject.backlog.bindView', 'Set as Backlog')}
            </Button>
          ) : null
        }
      />
      {tableState.activeProject ? (
        <ProjectViewTabStrip
          views={tableState.views}
          activeViewId={tableState.viewId ?? null}
          onPick={(viewId) => void tableState.switchView(viewId)}
        />
      ) : null}
      <ProjectViewBody
        tableState={tableState}
        rowActions={rowActions}
        backlogGroups={isBacklog ? groups : null}
      />
      <ProjectItemSlugDialog
        projectOrigin={slugOrigin}
        sourceTarget={slugSourceTarget ?? tableState.sourceTarget}
        onClose={() => rowActions.setSlugDialog(null)}
      />
      <ProjectMissingRepoDialog
        missingRepo={rowActions.missingDialogs.repoNotInOrca}
        onClose={() => rowActions.setRepoNotInOrca(null)}
        onAddRepo={addRepo}
      />
    </div>
  )
}

function ProjectViewBody({
  tableState,
  rowActions,
  backlogGroups
}: {
  tableState: ReturnType<typeof useProjectViewTable>
  rowActions: ReturnType<typeof useProjectRowActions>
  backlogGroups: readonly GitHubProjectBacklogGroup[] | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const { activeProject, error, loading, table, visibleTable } = tableState
  // Keep the board's document drop subscription stable across wrapper renders.
  const { editField } = rowActions
  const onEditField = useCallback(
    (row: GitHubProjectRow, fieldId: string, value: GitHubProjectFieldMutationValue | null) =>
      void editField(row, fieldId, value),
    [editField]
  )
  if (!activeProject) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        {t(
          'auto.components.github.project.ProjectViewWrapper.512fc171d6',
          'Choose a project to get started.'
        )}
      </div>
    )
  }
  if (loading && !table) {
    return <ProjectTableSkeleton />
  }
  if (error) {
    return (
      <ProjectViewErrorState
        error={error.error}
        totalCount={error.totalCount}
        host={activeProject.host}
        onOpenInGitHub={() => {
          if (table) {
            openAppHttpLink(`${table.project.url}/views/${table.selectedView.number ?? ''}`)
          }
        }}
      />
    )
  }
  if (visibleTable && rowActions.resolvedDialogRepoItem) {
    const dialogItem = rowActions.resolvedDialogRepoItem
    return (
      <GitHubItemDialog
        workItem={dialogItem.workItem}
        repoPath={dialogItem.repoPath}
        repoId={dialogItem.repoId}
        sourceContext={rowActions.dialogSourceContext}
        projectOrigin={dialogItem.origin}
        backLabel={t(
          'auto.components.github.project.ProjectViewWrapper.1aa7c952b9',
          'Project view'
        )}
        onUse={(item) => {
          rowActions.setDialogRepoItem(null)
          // Project actions start work immediately; TaskPage’s background creation flow does not apply.
          void launchWorkItemDirect({
            item,
            repoId: dialogItem.workItem.repoId,
            launchSource: 'task_page',
            telemetrySource: 'sidebar',
            openModalFallback: () => {
              if (item.url) {
                openAppHttpLink(item.url)
              }
            }
          })
        }}
        onClose={() => rowActions.setDialogRepoItem(null)}
      />
    )
  }
  if (!visibleTable) {
    return null
  }
  const list = (
    <ProjectViewList
      table={visibleTable}
      onOpenDialog={rowActions.openDialog}
      onEditField={onEditField}
      onEditAssignees={(row, add, remove) => void rowActions.editAssignees(row, add, remove)}
      onEditLabels={(row, add, remove) => void rowActions.editLabels(row, add, remove)}
      onEditIssueType={(row, issueType) => void rowActions.editIssueType(row, issueType)}
      onOpenInBrowser={(row) => {
        if (row.content.url) {
          openAppHttpLink(row.content.url)
        }
      }}
      onStartWork={rowActions.startWork}
      sourceTarget={tableState.sourceTarget}
      backlog={
        backlogGroups && tableState.currentProjectViewKey
          ? {
              scopeKey: tableState.currentProjectViewKey,
              groups: backlogGroups,
              query: tableState.currentAppliedOverride
            }
          : undefined
      }
    />
  )
  if (visibleTable.selectedView.layout === 'ROADMAP_LAYOUT') {
    return (
      <ProjectRoadmap table={visibleTable} onOpenDialog={rowActions.openDialog} fallback={list} />
    )
  }
  if (visibleTable.selectedView.layout === 'BOARD_LAYOUT') {
    return (
      <ProjectBoard
        table={visibleTable}
        onOpenDialog={rowActions.openDialog}
        onEditField={onEditField}
        fallback={list}
      />
    )
  }
  return list
}
