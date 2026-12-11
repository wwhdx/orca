import type { GitHubProjectBacklogGroup } from '../../../../../shared/github/projects/project-backlog-contract'
import type { GitHubProjectRow } from '../../../../../shared/github/projects/project-types'

type BacklogTreeItem<Value> = {
  key: string
  issueKey: string | null
  parentKey: string | null
  contentId: string | null
  value: Value
}

type BacklogIssueBranch<Value> = BacklogTreeItem<Value> & {
  kind: 'item'
  children: BacklogIssueBranch<Value>[]
  parentOutsideView: boolean
}

export type BacklogBranch<Value> =
  | BacklogIssueBranch<Value>
  | { kind: 'group'; key: string; title: string; children: BacklogIssueBranch<Value>[] }

export function projectBacklogForest<Value>(
  candidates: readonly BacklogTreeItem<Value>[],
  groups: readonly GitHubProjectBacklogGroup[]
): BacklogBranch<Value>[] {
  const items = candidates.map<BacklogIssueBranch<Value>>((candidate) => ({
    ...candidate,
    kind: 'item',
    children: [],
    parentOutsideView: false
  }))
  const issues = new Map<string, BacklogIssueBranch<Value>>()
  for (const item of items) {
    if (item.issueKey) {
      issues.set(item.issueKey, item)
    }
  }
  const readParent = (item: BacklogIssueBranch<Value>): BacklogIssueBranch<Value> | undefined =>
    issues.get(item.parentKey ?? '')
  const groupByRoot = new Map(
    groups.flatMap((group) => group.rootIds.map((id) => [id, group] as const))
  )
  const groupBranches = new Map<string, Extract<BacklogBranch<Value>, { kind: 'group' }>>()
  const roots: BacklogBranch<Value>[] = []
  for (const item of items) {
    const parent = readParent(item)
    const ancestors = new Set([item])
    let ancestor = parent
    while (ancestor && !ancestors.has(ancestor)) {
      ancestors.add(ancestor)
      ancestor = readParent(ancestor)
    }
    if (parent && !ancestor) {
      parent.children.push(item)
      continue
    }
    item.parentOutsideView = !!item.parentKey
    const group = groupByRoot.get(item.contentId ?? '')
    if (!group) {
      roots.push(item)
      continue
    }
    let branch = groupBranches.get(group.title)
    if (!branch) {
      branch = { kind: 'group', key: `group:${group.title}`, title: group.title, children: [] }
      groupBranches.set(group.title, branch)
      roots.push(branch)
    }
    branch.children.push(item)
  }
  return roots
}

export function projectBacklogTree(
  sortedRows: readonly GitHubProjectRow[],
  groups: readonly GitHubProjectBacklogGroup[]
): BacklogBranch<GitHubProjectRow>[] {
  return projectBacklogForest(
    sortedRows.map((row) => ({
      key: `item:${row.id}`,
      issueKey: row.itemType === 'ISSUE' ? row.content.url : null,
      parentKey: row.content.parentIssue?.url ?? null,
      contentId:
        row.itemType === 'ISSUE' || row.itemType === 'DRAFT_ISSUE'
          ? (row.content.id ?? null)
          : null,
      value: row
    })),
    groups
  )
}
