import { atom, read, set, Tree, update, type TreeItem } from 'orca'
import type { Group, Move, Task } from './protocol'

export const selection = atom<string | null>(null)
export const collapsed = atom<string[]>([])

export function taskName(tasks: Task[], id: string | null): string {
  const task = tasks.find((candidate) => candidate.id === id)
  return task ? `${task.ref} ${task.title}` : id ? '项目外任务' : '无父任务'
}

export function Hierarchy({
  result,
  preview
}: {
  result: ReturnType<typeof taskTree>
  preview: boolean
}) {
  return (
    <Tree
      label={preview ? '归属预览' : '项目任务'}
      items={result.items}
      expanded={result.branches.filter((key) => !read(collapsed).includes(key))}
      selected={read(selection) ?? ''}
      onSelect={({ key }) => set(selection, key)}
      onToggle={({ key, expanded }) =>
        update(collapsed, (keys) =>
          expanded ? keys.filter((item) => item !== key) : [...keys, key]
        )
      }
    />
  )
}

export function taskTree(
  tasks: Task[],
  groups: Group[],
  moves: Move[] = []
): { items: TreeItem[]; branches: string[]; valid: boolean } {
  const parents = new Map(tasks.map((task) => [task.id, task.parentId]))
  const nodes = new Map<string, TreeItem & { children: TreeItem[] }>(
    tasks.map((task) => [
      task.id,
      {
        key: task.id,
        label: task.title.slice(0, 200),
        description: [task.ref, task.status].filter(Boolean).join(' · ').slice(0, 200),
        icon: task.kind === 'draft' ? 'file-text' : 'check',
        children: []
      }
    ])
  )
  for (const move of moves) {
    parents.set(move.issueId, move.parentId)
  }

  const roots = new Map<string, TreeItem>()
  for (const [id, node] of nodes) {
    const parentId = parents.get(id)
    const parent = parentId ? nodes.get(parentId) : undefined
    if (parent) {
      parent.children.push(node)
    } else {
      roots.set(id, node)
    }
  }

  const items: TreeItem[] = []
  for (const group of groups) {
    const children: TreeItem[] = []
    for (const id of group.rootIds) {
      const root = roots.get(id)
      if (root) {
        children.push(root)
        roots.delete(id)
      }
    }
    if (children.length) {
      items.push({
        key: `group-${items.length}`,
        label: group.title,
        description: '主题分组',
        icon: 'folder',
        children
      })
    }
  }
  items.push(...roots.values())

  const branches: string[] = []
  const visiting = [...items]
  let tasksReached = 0
  for (let item = visiting.pop(); item; item = visiting.pop()) {
    if (nodes.has(item.key)) {
      tasksReached++
    }
    if (item.children?.length) {
      branches.push(item.key)
      visiting.push(...item.children)
    }
  }
  return { items, branches, valid: tasksReached === tasks.length }
}

export function previewGroups(current: Group[], proposed: Group[]): Group[] {
  const reassigned = new Set(proposed.flatMap((group) => group.rootIds))
  const combined = new Map(
    current.map(({ title, rootIds }) => [title, rootIds.filter((id) => !reassigned.has(id))])
  )
  for (const group of proposed) {
    combined.set(group.title, [...(combined.get(group.title) ?? []), ...group.rootIds])
  }
  return [...combined].map(([title, rootIds]) => ({ title, rootIds }))
}
