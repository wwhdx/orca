import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { FolderTree, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type {
  GitHubProjectBacklogPlan,
  GitHubProjectBacklogRequest,
  GitHubProjectBacklogState,
  GitHubProjectBacklogTask
} from '../../../../../shared/github/projects/project-backlog-contract'
import { projectBacklogForest, type BacklogBranch } from './project-backlog-tree'
import { requestProjectBacklog } from './useProjectBacklog'

function useBacklogPreviewTasks(projectId: string, planId: string, mutationId: string | undefined) {
  const [result, setResult] = useState<{
    mutationId: string | undefined
    tasks: GitHubProjectBacklogTask[] | null
    error?: string
  } | null>(null)
  useEffect(() => {
    let active = true
    async function read(): Promise<void> {
      const tasks: GitHubProjectBacklogTask[] = []
      let offset = 0
      let revision: string | undefined
      while (active) {
        const reply = await requestProjectBacklog({
          action: 'tasks',
          projectId,
          planId,
          offset,
          revision
        })
        if (!active) {
          return
        }
        if (reply.kind !== 'tasks' || (reply.nextOffset !== null && reply.nextOffset <= offset)) {
          setResult({
            mutationId,
            tasks: null,
            error: reply.kind === 'unavailable' ? reply.message : undefined
          })
          return
        }
        tasks.push(...reply.tasks)
        if (reply.nextOffset === null) {
          setResult({ mutationId, tasks })
          return
        }
        offset = reply.nextOffset
        revision = reply.revision
      }
    }
    void read()
    return () => {
      active = false
    }
  }, [mutationId, planId, projectId])
  return result?.mutationId === mutationId ? result : null
}

function toggleSelection(
  selected: ReadonlySet<string>,
  key: string,
  checked: boolean
): Set<string> {
  const next = new Set(selected)
  if (checked) {
    next.add(key)
  } else {
    next.delete(key)
  }
  return next
}

function PreviewTree({
  branches
}: {
  branches: BacklogBranch<GitHubProjectBacklogTask>[]
}): ReactNode {
  return (
    <ul className="space-y-1">
      {branches.map((branch) => (
        <li key={branch.key} className="min-w-0">
          {branch.kind === 'group' ? (
            <span className="flex items-center gap-1 font-medium">
              <FolderTree className="size-4 shrink-0 text-muted-foreground" />
              {branch.title}
            </span>
          ) : (
            <span>
              <span className="mr-1 text-muted-foreground">{branch.value.ref}</span>
              {branch.value.title}
            </span>
          )}
          {branch.children.length ? (
            <div className="ml-2 border-l border-border py-0.5 pl-3">
              <PreviewTree branches={branch.children} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

export function ProjectBacklogPreview({
  projectId,
  plan,
  state,
  sending,
  send
}: {
  projectId: string
  plan: GitHubProjectBacklogPlan
  state: GitHubProjectBacklogState
  sending: boolean
  send: (action: GitHubProjectBacklogRequest) => void
}): ReactNode {
  const t = useTranslate()
  const [moveIds, setMoveIds] = useState(() => new Set(plan.moves.map(({ issueId }) => issueId)))
  const [groupTitles, setGroupTitles] = useState(
    () => new Set(plan.groups.map(({ title }) => title))
  )
  const preview = useBacklogPreviewTasks(projectId, plan.id, state.mutation?.id)
  const allTasks = preview?.tasks
  const applied = state.applyResult?.planId === plan.id ? state.applyResult : null
  const selectedGroups = useMemo(
    () => plan.groups.filter(({ title }) => groupTitles.has(title)),
    [groupTitles, plan.groups]
  )
  const projection = useMemo(() => {
    if (!allTasks) {
      return null
    }
    const tasksById = new Map(allTasks.map((task) => [task.id, task]))
    const selectedParents = new Map(
      plan.moves
        .filter(({ issueId }) => moveIds.has(issueId))
        .map(({ issueId, parentId }) => [issueId, parentId])
    )
    const candidates = allTasks.map((task) => ({
      key: task.id,
      issueKey: task.kind === 'issue' ? task.id : null,
      parentKey: selectedParents.has(task.id)
        ? (selectedParents.get(task.id) ?? null)
        : task.parentId,
      contentId: task.id,
      value: task
    }))
    const projectedParents = new Map(candidates.map(({ key, parentKey }) => [key, parentKey]))
    const invalidGroup = selectedGroups.find(({ rootIds }) =>
      rootIds.some((id) => !tasksById.has(id) || tasksById.has(projectedParents.get(id) ?? ''))
    )
    const proposedRoots = new Set(selectedGroups.flatMap(({ rootIds }) => rootIds))
    const existing = state.groups.map((group) => ({
      ...group,
      rootIds: group.rootIds.filter((id) => !proposedRoots.has(id))
    }))
    return {
      tasksById,
      invalidGroup,
      forest: projectBacklogForest(candidates, [...existing, ...selectedGroups])
    }
  }, [allTasks, moveIds, plan.moves, selectedGroups, state.groups])
  const moveCount = [...moveIds].filter((id) => !applied?.appliedIds.includes(id)).length
  const disabled = sending || !!state.busy || state.fullRequested
  const taskName = (id: string | null, fallback?: string | null): string => {
    if (!id) {
      return t('githubProject.backlog.noParent', 'No parent')
    }
    const task = projection?.tasksById.get(id)
    return task
      ? `${task.ref} ${task.title}`
      : (fallback ?? t('githubProject.backlog.unavailableTask', 'Unavailable issue'))
  }
  return (
    <DialogContent scrollable className="sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>
          {plan.anchorId
            ? t('githubProject.backlog.suggestion', 'Task organization suggestion')
            : t('githubProject.backlog.preview', 'Project organization preview')}
        </DialogTitle>
        <DialogDescription>
          {t('githubProject.backlog.analyzedCount', '{{count}} issues and drafts in the project', {
            count: state.taskCount
          })}
        </DialogDescription>
      </DialogHeader>
      {plan.summary ? <p className="text-sm">{plan.summary}</p> : null}
      {!preview ? (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          {t('githubProject.backlog.loadingPreview', 'Loading project tasks')}
        </div>
      ) : !projection ? (
        <p role="alert" className="text-sm text-destructive">
          {preview.error ??
            t(
              'githubProject.backlog.previewUnavailable',
              'Close and reopen the preview to reload the tasks.'
            )}
        </p>
      ) : (
        <details open className="rounded-md border border-border p-3 text-sm">
          <summary className="mb-2 cursor-pointer font-medium">
            {t('githubProject.backlog.proposedTree', 'Proposed task tree')}
          </summary>
          <PreviewTree branches={projection.forest} />
        </details>
      )}
      {plan.moves.map((move) => {
        const task = projection?.tasksById.get(move.issueId)
        const confirmed = applied?.appliedIds.includes(move.issueId)
        return (
          <label
            key={move.issueId}
            className="flex items-start gap-2 rounded-md border border-border p-3 text-sm"
          >
            <Checkbox
              aria-label={taskName(move.issueId)}
              checked={moveIds.has(move.issueId) || !!confirmed}
              disabled={disabled || !!confirmed}
              onCheckedChange={(checked) =>
                setMoveIds((current) => toggleSelection(current, move.issueId, checked === true))
              }
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block font-medium">{taskName(move.issueId)}</span>
              <span className="block text-xs text-muted-foreground">
                {taskName(move.fromParentId, task?.parentTitle)} → {taskName(move.parentId)}
              </span>
              <span className="block text-xs">{move.reason}</span>
              {confirmed ? (
                <span className="block text-xs text-muted-foreground">
                  {t('githubProject.backlog.confirmed', 'Confirmed in GitHub')}
                </span>
              ) : null}
              {applied?.failedId === move.issueId ? (
                <span className="block text-xs text-destructive">
                  {t(
                    'githubProject.backlog.retryRelationship',
                    'Check this relationship before retrying'
                  )}
                </span>
              ) : null}
            </span>
          </label>
        )
      })}
      {plan.groups.map((group) => (
        <label
          key={group.title}
          className="flex items-start gap-2 rounded-md border border-border p-3 text-sm"
        >
          <Checkbox
            aria-label={group.title}
            checked={groupTitles.has(group.title)}
            disabled={disabled}
            onCheckedChange={(checked) =>
              setGroupTitles((current) => toggleSelection(current, group.title, checked === true))
            }
          />
          <span>
            <span className="block font-medium">{group.title}</span>
            <span className="block text-xs text-muted-foreground">
              {t('githubProject.backlog.saveLocalGroup', 'Save theme group in Orca')}
            </span>
          </span>
        </label>
      ))}
      {projection?.invalidGroup ? (
        <p role="status" className="text-sm text-destructive">
          {t(
            'githubProject.backlog.groupRequiresRoots',
            'Select the moves that make the tasks in “{{title}}” roots, or clear that group.',
            {
              title: projection.invalidGroup.title
            }
          )}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      <DialogFooter>
        <Button
          variant="ghost"
          disabled={disabled}
          onClick={() => send({ action: 'dismiss', projectId, planId: plan.id })}
        >
          {t('githubProject.backlog.ignore', 'Dismiss suggestion')}
        </Button>
        {plan.moves.length || plan.groups.length ? (
          <Button
            disabled={
              disabled ||
              !projection ||
              !!projection.invalidGroup ||
              (moveCount === 0 && !groupTitles.size)
            }
            onClick={() =>
              send({
                action: 'apply',
                projectId,
                planId: plan.id,
                moveIds: [...moveIds],
                groupTitles: [...groupTitles]
              })
            }
          >
            {moveCount
              ? t('githubProject.backlog.confirmMoves', 'Confirm changes in GitHub ({{count}})', {
                  count: moveCount
                })
              : t('githubProject.backlog.saveGroups', 'Save groups')}
          </Button>
        ) : null}
      </DialogFooter>
    </DialogContent>
  )
}
