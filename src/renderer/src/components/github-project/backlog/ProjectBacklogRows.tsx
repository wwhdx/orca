import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, FolderTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHubProjectRow } from '../../../../../shared/github/projects/project-types'
import type { GitHubProjectBacklogGroup } from '../../../../../shared/github/projects/project-backlog-contract'
import { projectBacklogTree, type BacklogBranch } from './project-backlog-tree'

function readCollapsed(cacheKey: string): ReadonlySet<string> {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? '[]')
    return new Set(Array.isArray(items) ? items.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

export function ProjectBacklogRows({
  rows,
  groups,
  scopeKey,
  searching,
  renderRow
}: {
  rows: GitHubProjectRow[]
  groups: readonly GitHubProjectBacklogGroup[]
  scopeKey: string
  searching: boolean
  renderRow: (row: GitHubProjectRow, prefix?: ReactNode) => ReactNode
}): ReactNode {
  const t = useTranslate()
  const cacheKey = `github-project-backlog-collapsed:${scopeKey}`
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    searching ? new Set() : readCollapsed(cacheKey)
  )
  const tree = useMemo(() => projectBacklogTree(rows, groups), [rows, groups])

  function toggle(key: string): void {
    const next = new Set(collapsed)
    if (next.has(key)) {
      next.delete(key)
    } else {
      next.add(key)
    }
    setCollapsed(next)
    if (!searching) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify([...next]))
      } catch {
        // The current view still keeps its fold state if storage is unavailable.
      }
    }
  }

  function renderBranch(branch: BacklogBranch<GitHubProjectRow>, depth: number): ReactNode {
    const expanded = !collapsed.has(branch.key)
    const title = branch.kind === 'group' ? branch.title : branch.value.content.title
    const disclosure =
      branch.children.length > 0 ? (
        <Button
          variant="ghost-inset"
          size="icon"
          className="size-6 shrink-0"
          aria-expanded={expanded}
          aria-label={t('githubProject.backlog.toggleBranch', 'Toggle {{title}}', { title })}
          onClick={() => toggle(branch.key)}
        >
          <ChevronRight className={cn('size-3.5', expanded && 'rotate-90')} />
        </Button>
      ) : (
        <span className="size-6 shrink-0" />
      )
    const parent =
      branch.kind === 'item' && branch.parentOutsideView && branch.value.content.parentIssue
    return (
      <Fragment key={branch.key}>
        {branch.kind === 'group' ? (
          <div className="flex min-h-9 items-center gap-1 border-b border-border/50 bg-muted/40 px-3 text-sm font-medium">
            {disclosure}
            <FolderTree className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{branch.title}</span>
          </div>
        ) : (
          renderRow(
            branch.value,
            <div
              className="flex shrink-0 items-center"
              style={{ paddingInlineStart: `${depth * 0.75}rem` }}
            >
              {disclosure}
              {parent && (
                <span
                  className="mr-1 text-xs text-muted-foreground"
                  title={parent.title}
                  aria-label={t('githubProject.backlog.parentIssue', 'Parent issue {{title}}', {
                    title: parent.title
                  })}
                >
                  ↳ #{parent.number}
                </span>
              )}
            </div>
          )
        )}
        {expanded ? branch.children.map((child) => renderBranch(child, depth + 1)) : null}
      </Fragment>
    )
  }

  return tree.map((branch) => renderBranch(branch, 0))
}
